import { defineConfig } from "vitest/config";
import postgres from "./vitest.config";

export default defineConfig({
  ...postgres,
  test: {
    ...postgres.test,
    environment: "happy-dom",
    setupFiles: ["tests/unit/setup.ts"],
    include: ["tests/unit/**/*.test.ts", "src/**/*.unit.test.ts"],
  },
});
