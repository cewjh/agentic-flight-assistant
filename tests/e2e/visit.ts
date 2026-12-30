import type { Page } from "@playwright/test";

/** Opens a page and waits until React has taken over: a click before that is lost. */
export async function visit(page: Page, path: string) {
  await page.goto(path);
  await page.waitForFunction(() =>
    Object.keys(document.querySelector("button") ?? {}).some((key) => key.startsWith("__react")),
  );
}
