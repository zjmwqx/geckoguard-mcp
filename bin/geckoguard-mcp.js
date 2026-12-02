#!/usr/bin/env node

import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";

try {
  loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url)));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

const { startStdio } = await import("@geckoguard/mcp-server/stdio");
await startStdio();
