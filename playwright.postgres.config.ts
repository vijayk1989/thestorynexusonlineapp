import { defineConfig, devices } from "@playwright/test";

const port = 1436;
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
    testDir: "./tests/postgres",
    outputDir: "./test-results/postgres",
    workers: 1,
    reporter: "list",
    projects: [{ name: "chromium" }],
    use: { ...devices["Desktop Chrome"], baseURL, screenshot: "only-on-failure" },
    webServer: {
        command: `node scripts/migrate-postgres.mjs --local && npm run dev:postgres -- --port ${port}`,
        url: baseURL,
        timeout: 120_000,
        reuseExistingServer: false,
    },
});
