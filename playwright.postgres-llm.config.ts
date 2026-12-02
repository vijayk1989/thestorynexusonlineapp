import { defineConfig } from "@playwright/test";
import postgres from "./playwright.postgres.config";

export default defineConfig({
    ...postgres,
    testDir: "./tests/postgres-live",
    outputDir: "./test-results/postgres-live",
    timeout: 180_000,
});
