import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/candidate/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: ["packages/candidate-engine/src/**/*.ts"],
      thresholds: { lines: 100, statements: 100, functions: 100, branches: 98 },
    },
  },
});
