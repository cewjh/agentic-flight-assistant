import { expect, type Page, test } from "@playwright/test";
import { visit } from "./visit.ts";

const log = (page: Page) => page.getByRole("log");

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Mesajınız", exact: true }).fill(text);
  await page.getByRole("button", { name: "Gönder" }).click();
}

async function openChat(page: Page) {
  await visit(page, "/");
  await page.getByRole("button", { name: "Asistanı aç" }).click();
  await expect(page.getByRole("textbox", { name: "Mesajınız", exact: true })).toBeVisible();
}

test("asks about a delay, cancels after approval and sees it under bookings @phone", async ({
  page,
}) => {
  await openChat(page);
  await send(page, "Yarınki uçuşumda rötar var mı?");
  await expect(log(page)).toContainText("Biletlerinize bakıldı");
  await expect(log(page)).toContainText("Uçuş durumu alındı");
  await expect(log(page)).toContainText("Uçuşunuz rötarlı görünüyor.");

  await send(page, "O zaman iptal et");
  const card = page.getByRole("region", { name: /iptal/i });
  await expect(card).toContainText(/\d TL/);
  await expect(card).toContainText("Siz onaylamadan hiçbir şey değişmez");
  await expect(log(page)).not.toContainText("Bilet iptal edildi");

  await card.getByRole("button", { name: "Onayla ve iptal et" }).click();
  await expect(log(page)).toContainText("Bilet iptal edildi");
  await expect(log(page)).toContainText("İşleminiz tamamlandı.");
  await expect(card.getByRole("button")).toHaveCount(0);
  // The keyboard stays in the panel although the pressed button is gone.
  await page.keyboard.press("Escape");
  await expect(log(page)).toHaveCount(0);

  // The conversation is still there after a reload, and the booking has changed.
  await visit(page, "/biletlerim");
  await expect(page.getByRole("main").getByText("Bilet iptal edildi")).toHaveCount(1);
  await page.getByRole("button", { name: "Asistanı aç" }).first().click();
  await expect(log(page)).toContainText("İşleminiz tamamlandı.");
});

test("changes nothing when the visitor declines", async ({ page }) => {
  await openChat(page);
  await send(page, "Biletimi iptal et");
  await page.getByRole("button", { name: "Vazgeç" }).click();
  await expect(log(page)).toContainText("Bilet iptal edilmedi");
  await expect(log(page)).toContainText("hiçbir şeyi değiştirmedim");

  await visit(page, "/biletlerim");
  await expect(page.getByRole("heading", { level: 3 })).toHaveCount(3);
  await expect(page.getByRole("main").getByText("Bilet iptal edildi")).toHaveCount(0);
});

test("buys a ticket", async ({ page }) => {
  await openChat(page);
  const date = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
  await send(page, `${date} için bilet satın al`);
  await page.getByRole("button", { name: "Onayla ve bileti al" }).click();
  await expect(log(page)).toContainText("Bilet alındı");

  await visit(page, "/biletlerim");
  await expect(page.getByRole("main").getByText("Test Yolcu")).toBeVisible();
  await expect(page.getByRole("heading", { level: 3 })).toHaveCount(4);
});

test("another visitor does not see the bookings or the conversation", async ({ page, browser }) => {
  await openChat(page);
  await send(page, "Biletlerimi göster");
  await expect(log(page)).toContainText("Biletlerinize bakıldı");
  await visit(page, "/biletlerim");
  const code = await page.locator("dd").first().innerText();

  const other = await (await browser.newContext()).newPage();
  await openChat(other);
  await expect(log(other)).toContainText("Merhaba.");
  await visit(other, "/biletlerim");
  await expect(other.getByRole("heading", { level: 3 })).toHaveCount(3);
  await expect(other.getByRole("main")).not.toContainText(code);
});

test("offers no retry when the answer fails after a finished change", async ({ page }) => {
  await openChat(page);
  await send(page, "Biletimi iptal et, sonra bağlantı kesintisi olsun");
  await page.getByRole("button", { name: "Onayla ve iptal et" }).click();
  await expect(log(page).getByRole("alert")).toContainText("Biletlerim sayfasında");
  await expect(log(page)).toContainText("Bilet iptal edildi");
  await expect(page.getByRole("button", { name: "Tekrar dene" })).toHaveCount(0);
});

test("a card cannot be answered after another message", async ({ page }) => {
  await openChat(page);
  await send(page, "Biletimi iptal et");
  await expect(page.getByRole("button", { name: "Onayla ve iptal et" })).toBeVisible();
  await send(page, "merhaba");
  await expect(log(page)).toContainText("Bu kart artık geçerli değil");
  await expect(page.getByRole("button", { name: "Onayla ve iptal et" })).toHaveCount(0);
});

test("a card without its values cannot be approved", async ({ page }) => {
  await page.route("**/api/pending-actions/**", (route) => route.fulfill({ status: 500 }));
  await openChat(page);
  await send(page, "Biletimi iptal et");
  await expect(log(page)).toContainText("Görmeden onaylamayın");
  await expect(page.getByRole("button", { name: /^Onayla/ })).toHaveCount(0);
});

test("a double click on send neither stops the answer nor sends twice", async ({ page }) => {
  await openChat(page);
  await page.getByRole("textbox", { name: "Mesajınız", exact: true }).fill("merhaba");
  await page.getByRole("button", { name: "Gönder" }).dblclick();
  await expect(log(page)).toContainText("yardımcı olabilirim");
  await expect(log(page).getByText("Siz: merhaba")).toHaveCount(1);
});
