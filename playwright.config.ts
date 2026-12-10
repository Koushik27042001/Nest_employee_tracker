import { defineConfig } from "@playwright/test";

const webUrl = "http://localhost:" + (Number(process.env.E2E_WEB_PORT) || 5173);
const port = new URL(webUrl).port;

export default defineConfig({
  testDir: "./tests/browser",
  use: {
    baseURL: webUrl,
    channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL,
  },
  webServer: {
    command: `npm run dev -w @nest/web -- --port ${port}`,
    url: webUrl,
    reuseExistingServer: !process.env.CI,
  },
});
