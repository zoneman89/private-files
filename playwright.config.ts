// QA suite: every tool, its options and real use cases, in a real browser, against the production build and headers.
//   npm run qa            (builds first: npm run build && npm run qa)
//   npm run qa -- -g "PDF → Excel"     one area
//   npm run qa:report     open the HTML report
//   QA_URL=https://… npm run qa        against a deployed site instead of a local build
import { defineConfig } from "@playwright/test";

const url = process.env.QA_URL || "http://127.0.0.1:5174";

export default defineConfig({
  testDir: "qa/tests",
  timeout: process.env.CI ? 360_000 : 180_000,   // CI runners can be slow enough for the Office engine to need its restart
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: process.env.CI ? 2 : 3,
  retries: 0,
  maxFailures: process.env.CI ? 5 : 0,   // in CI, stop early and print the errors instead of running into the job timeout
  reporter: [["list"], ["html", { outputFolder: "qa/report", open: "never" }]],
  outputDir: "qa/results",
  use: {
    baseURL: url,
    // full Chromium (not the headless shell): WebCodecs, MediaRecorder and service workers behave like in Chrome
    channel: "chromium",
    // a virtual audio clock: with a sleeping monitor as the default speaker the real one never advances, and the
    // clips recorded by app.video() come out empty (QA 2026-12-23)
    launchOptions: { args: ["--disable-audio-output"] },
    acceptDownloads: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  // the same server and security headers as production
  webServer: process.env.QA_URL ? undefined : { command: "PORT=5174 node serve.mjs", url: "http://127.0.0.1:5174/healthz", reuseExistingServer: !process.env.CI, timeout: 30_000 },
});
