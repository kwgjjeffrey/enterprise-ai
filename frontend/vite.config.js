import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import { checkScreenChunks, screenChunks } from "./scripts/screen-chunks.mjs";

export default defineConfig({
  plugins: [tailwindcss(), checkScreenChunks()],
  build: { rolldownOptions: { output: { codeSplitting: screenChunks } } },
  define: { __ATS_REVISION__: JSON.stringify(process.env.ATS_CODE_REVISION || execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim()) },
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    dedupe: ["react", "react-dom"],
  },
  server: {
    headers: { "Content-Security-Policy": "frame-ancestors 'self' http://127.0.0.1:53482" },
    proxy: { "/api": { target: process.env.ATS_API_PROXY || "http://127.0.0.1:4182", ws: true } },
  },
});
