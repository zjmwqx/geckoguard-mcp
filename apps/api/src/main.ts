import { loadEnvFile } from "node:process";
import { createApp } from "./app.js";

try {
  loadEnvFile();
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const port = Number(process.env.PORT ?? 4102);
if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
  throw new Error("PORT must be a valid TCP port.");
}

const app = createApp();
const server = app.listen(port, process.env.HOST ?? "0.0.0.0", () => {
  console.info(`GeckoGuard MCP listening on port ${port}`);
});

const stop = () => {
  server.close((error) => {
    if (error) process.exitCode = 1;
  });
  server.closeIdleConnections();
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
