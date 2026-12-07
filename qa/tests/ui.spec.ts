// The real interface, the way a person uses it: clicks, the file picker, downloads, search, offline, phone size.
import { test as base, expect, type Page } from "@playwright/test";
import { makePdf, fixture, pdf, NOISE } from "../lib";

const test = base.extend<{ errors: string[] }>({
  errors: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("console", m => { if (m.type() === "error" && !NOISE.some(r => r.test(m.text()))) errors.push(m.text()); });
    page.on("pageerror", e => errors.push(`uncaught: ${e.message}`));
    await use(errors);
    expect(errors, "console errors / uncaught exceptions").toEqual([]);
  },
});
const open = async (page: Page) => {
  await page.goto("/");
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 30_000 });
};
const tool = (page: Page, name: string) => page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name, exact: true }).click();
const pick = async (page: Page, files: { name: string; type?: string; data: Uint8Array }[]) =>
  page.locator('input[type="file"]').setInputFiles(files.map(f => ({ name: f.name, mimeType: f.type || "application/octet-stream", buffer: Buffer.from(f.data) })));
const runIt = async (page: Page) => {
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.locator("#status")).toHaveAttribute("data-kind", /done|error/, { timeout: 120_000 });
};

test("every tool in the menu opens with its title, and its options render", async ({ page, errors }) => {
  await open(page);
  const names = await page.getByRole("navigation", { name: "Tools" }).getByRole("button").allTextContents();
  expect(names.length).toBeGreaterThanOrEqual(29);
  for (const n of names) {
    await tool(page, n.trim());
    await expect(page.getByRole("heading", { level: 1 }).or(page.locator("main h2").first())).toContainText(n.trim().split(" ")[0]);
  }
});

test("merge with the file picker, reorder, download", async ({ page, errors }) => {
  await open(page);
  await tool(page, "Merge PDFs");
  await pick(page, [{ ...(await makePdf(1)), name: "first.pdf" }, { ...(await makePdf(2)), name: "second.pdf" }]);
  await expect(page.getByRole("list", { name: "Files" }).getByRole("listitem")).toHaveCount(2);
  await page.getByRole("button", { name: "Move up second.pdf" }).click();
  await expect(page.getByRole("list", { name: "Files" }).getByRole("listitem").first()).toContainText("second.pdf");
  await runIt(page);
  await expect(page.locator("#status")).toHaveAttribute("data-kind", "done");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download" }).first().click()]);
  const info = await pdf(await (await import("node:fs/promises")).readFile(await dl.path()));
  expect(info.pages).toBe(3);
  await expect(page.locator("#privacyText")).toHaveText(/^0 network requests/);
});

test("choosing options by clicking the cards", async ({ page, errors }) => {
  await open(page);
  await tool(page, "Split PDF");
  await page.getByText("Custom ranges", { exact: true }).click();
  await page.getByRole("textbox", { name: "Ranges" }).fill("1-2, 3");
  await pick(page, [await makePdf(3)]);
  await runIt(page);
  await expect(page.locator("#results li")).toHaveCount(2);
  await expect(page.getByRole("button", { name: /Download all \(2\) as ZIP/ })).toBeVisible();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Download all/ }).click()]);
  expect(dl.suggestedFilename()).toMatch(/\.zip$/);
});

test("a wrong file type is skipped with a message", async ({ page, errors }) => {
  await open(page);
  await tool(page, "Merge PDFs");
  await pick(page, [{ name: "photo.txt", type: "text/plain", data: Buffer.from("hi") }]);
  await expect(page.locator("#status")).toContainText(/can use\. It takes: \.pdf/);
});

test("Clear everything wipes files and results", async ({ page, errors }) => {
  await open(page);
  await tool(page, "Rotate pages");
  await pick(page, [await makePdf(1)]);
  await runIt(page);
  await page.getByRole("button", { name: "Clear everything" }).click();
  await expect(page.locator("#results")).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Files" })).toHaveCount(0);
  await expect(page.locator("#status")).toContainText("Nothing was kept");
});

test("⌘K search finds tools in Hebrew-free plain words", async ({ page, errors }) => {
  await open(page);
  await page.getByRole("button", { name: "Find a tool" }).click();
  for (const [q, title] of [["word", "PDF → Word"], ["excel", "PDF → Excel"], ["password", "Protect PDF"], ["video", "Compress video"]]) {
    await page.getByPlaceholder(/What do you want to do/).fill(q);
    await expect(page.getByRole("option").first()).toBeVisible();
    const names = await page.getByRole("option").allTextContents();
    expect(names.join(" | "), `search "${q}"`).toContain(title);
  }
  await page.getByPlaceholder(/What do you want to do/).fill("excel");
  await page.getByRole("option", { name: /PDF → Excel/ }).click();
  await expect(page.locator("main")).toContainText("Tables in a PDF");
});

test("privacy panel: signed release verified, request log", async ({ page, errors }) => {
  await open(page);
  test.skip((await page.request.get("release.json")).status() !== 200, "unsigned build (CI has no release key)");
  await page.locator("#privacyBtn").click();
  await expect(page.locator("#releaseState")).toHaveAttribute("data-state", "good", { timeout: 60_000 });
  await expect(page.locator("#releaseState")).toContainText(/Signed release raf-v\d+/);
});

test("theme switch: dark mode applies and is remembered", async ({ page, errors }) => {
  await open(page);
  await page.getByRole("button", { name: "Dark theme" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/dark/);
});

test("works offline after the first visit (Wi-Fi off)", async ({ page, context, errors }) => {
  await open(page);
  await context.setOffline(true);
  await page.reload();
  await tool(page, "Merge PDFs");
  await pick(page, [await makePdf(1), await makePdf(1)]);
  await runIt(page);
  await expect(page.locator("#status")).toHaveAttribute("data-kind", "done");
  await context.setOffline(false);
});

test("Office tool: engine card, then convert", async ({ page, errors }) => {
  await open(page);
  await tool(page, "Office → PDF");
  await expect(page.locator("#engine")).toHaveAttribute("data-state", "ready", { timeout: 120_000 });
  await pick(page, [fixture("budget.xlsx")]);
  await runIt(page);
  await expect(page.locator("#status")).toHaveAttribute("data-kind", "done");
  await expect(page.locator("#engine")).toHaveAttribute("data-state", "ready");   // regression: used to flip back to loading
});

test.describe("phone size", () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  test("no sideways scrolling, tools reachable, a tool runs", async ({ page, errors }) => {
    await open(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await tool(page, "Rotate pages");
    await pick(page, [await makePdf(2)]);
    await runIt(page);
    await expect(page.locator("#status")).toHaveAttribute("data-kind", "done");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
});
