import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

// In the Linux sandbox, Playwright's own browser download is too slow, so the
// Debian Chromium is used. On Windows (and elsewhere) Playwright uses the
// browser installed by `npx playwright install chromium`.
const linuxSystemChromium =
  process.platform === "linux" && existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined;

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  expect: { timeout: 5_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:1420",
    headless: true,
    viewport: { width: 1100, height: 720 },
    launchOptions: linuxSystemChromium
      ? {
          executablePath: linuxSystemChromium,
          args: ["--no-sandbox", "--disable-dev-shm-usage"],
        }
      : {},
  },
  webServer: {
    command: "npm run dev",
    url: "http://127.0.0.1:1420",
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
