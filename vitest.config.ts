import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      shared: path.resolve(__dirname, "src/Lexical/shared/src"),
    },
  },
  test: {
    environment: "node",
    include: [
      "tests/unit/postgres*.test.ts",
      "tests/unit/{thinking,responseRules}.test.ts",
      "src/features/postgres/**/*.unit.test.ts",
      "worker/postgres/**/*.unit.test.ts",
    ],
    restoreMocks: true,
    clearMocks: true,
  },
});
