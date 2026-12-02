import { fileURLToPath } from "node:url";
import express from "express";
import type { ErrorRequestHandler, Request, RequestHandler } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { z } from "zod";
import {
  ddInputSchema,
  rwaInputSchema,
  scoutInputSchema,
  swapInputSchema,
  TOKEN_PRESETS,
} from "@geckoguard/core";
import { createAgentServices, createMcpServer } from "@geckoguard/mcp-server";
import type { ServiceOptions } from "@geckoguard/mcp-server";
import { makeMcpConfig } from "./mcpConfig.js";
import { loadScenarios } from "./scenarios.js";

const defaultWebRoot = fileURLToPath(new URL("../../web/dist", import.meta.url));
const attribution = { text: "Data powered by CoinGecko API", url: "https://www.coingecko.com/en/api" };
const ndjson = "application/x-ndjson";

export interface AppOptions extends ServiceOptions {
  publicUrl?: string;
  webRoot?: string | false;
  maxConcurrentRuns?: number;
}

function canonicalOrigin(input: string): string {
  const url = new URL(input);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("GECKOGUARD_PUBLIC_URL requires an HTTP(S) origin.");
  }
  return url.origin;
}

function isLoopback(host: string): boolean {
  return /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host);
}

function matchesOrigin(request: Request, publicOrigin: string | undefined): boolean {
  const origin = request.get("origin");
  if (!origin) return true;
  if (publicOrigin) return origin === publicOrigin;
  try {
    const url = new URL(origin);
    return isLoopback(url.host) && isLoopback(request.get("host") ?? "") &&
      ["http:", "https:"].includes(url.protocol) && origin === url.origin;
  } catch {
    return false;
  }
}

function route<T>(schema: z.ZodType<T>, run: (input: T) => Promise<unknown>): RequestHandler {
  return async (request, response) => {
    const input = schema.safeParse(request.body ?? {});
    if (!input.success) {
      response.status(400).json({
        error: "Invalid agent input.",
        issues: input.error.issues.map(({ path, message }) => ({ path, message })),
      });
      return;
    }
    response.json(await run(input.data));
  };
}

export function createApp(options: AppOptions = {}) {
  const services = createAgentServices(options);
  const mode = services.context().mode;
  const url = options.publicUrl ?? process.env.GECKOGUARD_PUBLIC_URL;
  const publicOrigin = url ? canonicalOrigin(url) : undefined;
  const maxConcurrentRuns = options.maxConcurrentRuns ?? 12;
  const app = express();
  app.disable("x-powered-by");
  app.use((_request, response, next) => {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    next();
  });
  app.use(["/api", "/mcp"], (_request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    next();
  });

  const requireOrigin: RequestHandler = (request, response, next) => {
    if (!matchesOrigin(request, publicOrigin)) {
      if (request.path === "/mcp") {
        response.status(403).json({ jsonrpc: "2.0", error: { code: -32000, message: "Origin not allowed." }, id: null });
      } else {
        response.status(403).json({ error: "Origin not allowed." });
      }
      return;
    }
    next();
  };

  let activeRuns = 0;
  const bound = (handler: RequestHandler): RequestHandler => async (request, response, next) => {
    if (activeRuns >= maxConcurrentRuns) {
      response.setHeader("Retry-After", "2");
      if (request.path === "/mcp") {
        response.status(503).json({ jsonrpc: "2.0", error: { code: -32000, message: "Service is busy. Retry shortly." }, id: null });
      } else {
        response.status(503).json({ error: "Service is busy. Retry shortly." });
      }
      return;
    }
    activeRuns++;
    try {
      await handler(request, response, next);
    } finally {
      activeRuns--;
    }
  };

  app.get("/api/health", (_request, response) => {
    response.json({ status: "ok", mode, mcp: { status: "online", path: "/mcp" }, presets: TOKEN_PRESETS, attribution });
  });
  app.get("/api/mcp/config", (request, response) => {
    const host = request.get("host") ?? "";
    const origin = publicOrigin ?? (isLoopback(host) ? `${request.protocol}://${host}` : "http://localhost:4102");
    response.json(makeMcpConfig(origin, publicOrigin !== undefined));
  });
  app.get("/api/guardrail/scenarios", bound(async (_request, response) => {
    try {
      response.json(await loadScenarios(services));
    } catch {
      response.status(503).json({ error: "Market-aligned presets are unavailable. Enter a quote manually or retry shortly." });
    }
  }));
  app.use(express.json({ limit: "48kb" }));
  app.post("/api/agent/dd", requireOrigin, bound(async (request, response, next) => {
    if (!(request.get("accept") ?? "").includes(ndjson)) {
      await route(ddInputSchema, services.tokenDueDiligence)(request, response, next);
      return;
    }
    const input = ddInputSchema.safeParse(request.body);
    if (!input.success) {
      response.status(400).json({ error: "Invalid due diligence input." });
      return;
    }
    response.type(ndjson);
    response.setHeader("X-Accel-Buffering", "no");
    response.flushHeaders();
    const send = (event: object) => {
      if (!response.destroyed && !response.writableEnded) response.write(JSON.stringify(event) + "\n");
    };
    try {
      const result = await services.tokenDueDiligence(input.data, (step) => send({ type: "step", step }));
      send({ type: "result", result });
    } catch {
      send({ type: "error", error: "Due diligence could not be completed." });
    } finally {
      response.end();
    }
  }));
  app.post("/api/agent/check-swap", requireOrigin, bound(route(swapInputSchema, services.checkSwap)));
  app.post("/api/agent/scout", requireOrigin, bound(route(scoutInputSchema, services.scoutPools)));
  app.post("/api/agent/rwa-check", requireOrigin, bound(route(rwaInputSchema, services.checkRwa)));

  app.post("/mcp", requireOrigin, bound(async (request, response) => {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    const server = createMcpServer(services);
    // The SDK may return from handleRequest while async tools are still running.
    const closed = new Promise<void>((resolve) => response.once("close", resolve));
    try {
      await server.connect(transport);
      await transport.handleRequest(request, response, request.body);
      await closed;
    } finally {
      await server.close();
    }
  }));
  app.all("/mcp", requireOrigin, (_request, response) => {
    response.setHeader("Allow", "POST");
    response.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null });
  });
  app.use("/api", (_request, response) => {
    response.status(404).json({ error: "API route not found." });
  });

  if (options.webRoot !== false) {
    const webRoot = options.webRoot ?? defaultWebRoot;
    app.use(express.static(webRoot));
    app.get("/{*path}", (_request, response) => {
      response.sendFile("index.html", { root: webRoot });
    });
  }
  const handleError: ErrorRequestHandler = (error, request, response, next) => {
    if (response.headersSent) {
      next(error);
      return;
    }
    const status = error.status === 400 || error.status === 413 || error.status === 404 ? error.status : 500;
    const message = status === 400 ? "Invalid request body." :
      status === 413 ? "Request body is too large." :
      status === 404 ? "Resource not found." :
      "GeckoGuard could not complete the request.";
    if (request.path === "/mcp") {
      response.status(status).json({ jsonrpc: "2.0", error: { code: status === 400 ? -32700 : -32000, message }, id: null });
      return;
    }
    response.status(status).json({ error: message });
  };
  app.use(handleError);
  return app;
}
