import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import path from "path";

const appDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    environment: "node",
    testTimeout: 15000,
    hookTimeout: 15000,
    include: [
      "src/lib/__tests__/**/*.test.ts",
      "src/app/api/**/*.test.ts",
      "../../packages/skills/__tests__/**/*.test.ts",
    ],
    // Task 7: coverage gate — deterministic stats tool (utils.ts) stays
    // measured; CI enforces the thresholds below.
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      thresholds: { lines: 80, functions: 80, branches: 70 },
      include: ["src/lib/utils.ts"],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(appDir, "src"),
      // Ruling R11 (tools-gateway Task 3): mirror of the tsconfig `paths`
      // entry above — vitest must resolve the same single zod copy
      // (apps/web/node_modules/zod) for packages/tools imports.
      zod: path.resolve(appDir, "node_modules/zod"),
      // Checkpoint service (packages/context) alias for tests
      "@packages/context": path.resolve(appDir, "../../packages/context"),
    },
  },
});
