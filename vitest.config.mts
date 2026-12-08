import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      // List every source file that must be covered. Adding a source file here
      // without a matching test fails CI — that is the 100% coverage gate.
      include: ["src/index.ts", "src/llms-text.ts", "src/markdown-route.ts"],
      provider: "v8",
      thresholds: {
        branches: 100,
        functions: 100,
        lines: 100,
        statements: 100,
      },
    },
    environment: "node",
    exclude: ["**/node_modules/**", "dist/**"],
    // Shared dev hosts: keep test parallelism low.
    maxWorkers: 2,
    typecheck: {
      tsconfig: "./tsconfig.test.json",
    },
  },
});
