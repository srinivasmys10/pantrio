import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Profiling harness: `npm run bench`. Separate from the normal test run so it never slows `npm test`.
export default defineConfig({
  esbuild: { jsx: "automatic" },
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: { include: ["bench/**/*.bench-run.ts"], environment: "node", setupFiles: ["tests/setup.ts"], testTimeout: 120_000 },
});
