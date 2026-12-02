import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@geckoguard/core": fileURLToPath(new URL("./packages/core/src/index.ts", import.meta.url)),
      "@geckoguard/mcp-server": fileURLToPath(new URL("./packages/mcp-server/src/index.ts", import.meta.url)),
    },
  },
  test: { include: ["tests/**/*.test.ts"], testTimeout: 15_000 },
});
