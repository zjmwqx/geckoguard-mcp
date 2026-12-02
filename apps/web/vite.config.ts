import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const api = process.env.GECKOGUARD_DEV_API_ORIGIN ?? "http://localhost:4102";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": api,
      "/mcp": api,
    },
  },
});
