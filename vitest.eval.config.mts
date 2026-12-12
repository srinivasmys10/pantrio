import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// AI prompt checks: `npm run eval:cards`. They call the real AI, so they're never part of `npm test` or `npm run bench`.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: { include: ["bench/**/*.eval-run.ts"], environment: "node", setupFiles: ["tests/setup.ts"], testTimeout: 900_000 },
});
