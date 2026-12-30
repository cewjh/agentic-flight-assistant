import { expect, test } from "@playwright/test";
import { visit } from "./visit.ts";

test("the admin signs in, reads the panel, changes a limit and signs out", async ({ page }) => {
  await visit(page, "/admin/settings");
  await expect(page.getByRole("heading", { name: "Ayarlar" })).toHaveCount(0);

  await page.getByLabel("Şifre").fill("wrong");
  await page.getByRole("button", { name: "Giriş yap" }).click();
  await expect(page.getByRole("alert")).toHaveText("Şifre yanlış.");

  // From .dev.vars.fake.example.
  await page.getByLabel("Şifre").fill("e2e-admin-password");
  await page.getByRole("button", { name: "Giriş yap" }).click();
  await expect(page.getByRole("heading", { name: "Konuşmalar" })).toBeVisible();

  await page.getByRole("link", { name: "Ayarlar" }).click();
  await page.getByLabel("Ziyaretçi başına günlük mesaj").fill("35");
  await page.getByRole("button", { name: "Ayarları kaydet" }).click();
  await expect(page.getByRole("status")).toHaveText("Ayarlar kaydedildi.");
  await page.reload();
  await expect(page.getByLabel("Ziyaretçi başına günlük mesaj")).toHaveValue("35");

  await page.getByRole("button", { name: "Çıkış yap" }).click();
  await expect(page.getByLabel("Şifre")).toBeVisible();
  expect((await page.request.get("/admin/documents")).status()).toBe(401);
});
