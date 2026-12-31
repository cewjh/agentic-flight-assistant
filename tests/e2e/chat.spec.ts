import { expect, type Page, test, type WebSocketRoute } from "@playwright/test";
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
  await visit(page, "/bookings");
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

  await visit(page, "/bookings");
  await expect(page.getByRole("heading", { level: 3 })).toHaveCount(3);
  await expect(page.getByRole("main").getByText("Bilet iptal edildi")).toHaveCount(0);
});

test("buys a ticket", async ({ page }) => {
  await openChat(page);
  const date = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
  await send(page, `${date} için bilet satın al`);
  await page.getByRole("button", { name: "Onayla ve bileti al" }).click();
  await expect(log(page)).toContainText("Bilet alındı");

  await visit(page, "/bookings");
  await expect(page.getByRole("main").getByText("Test Yolcu")).toBeVisible();
  await expect(page.getByRole("heading", { level: 3 })).toHaveCount(4);
});

test("another visitor does not see the bookings or the conversation", async ({ page, browser }) => {
  await openChat(page);
  await send(page, "Biletlerimi göster");
  await expect(log(page)).toContainText("Biletlerinize bakıldı");
  await visit(page, "/bookings");
  const code = await page.locator("dd").first().innerText();

  const other = await (await browser.newContext()).newPage();
  await openChat(other);
  await expect(log(other)).toContainText("Merhaba.");
  await visit(other, "/bookings");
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

test("stop keeps the draft and the keyboard stays in the panel", async ({ page }) => {
  await openChat(page);
  const input = page.getByRole("textbox", { name: "Mesajınız", exact: true });
  await send(page, "uzun bir cevap ver");
  await expect(log(page)).toContainText("Uzun bir cevap.");
  await input.fill("sıradaki sorum");
  // Longer than the moment after sending in which the button does nothing.
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: "Durdur" }).click();
  // The whole answer takes about seven seconds.
  await expect(page.getByRole("button", { name: "Gönder" })).toBeVisible({ timeout: 3_000 });
  await expect(input).toHaveValue("sıradaki sorum");
  await page.keyboard.press("Escape");
  await expect(log(page)).toHaveCount(0);
});

test("an outage neither repeats a page request nor loses what the visitor wrote", async ({
  page,
}) => {
  // The outage has to last longer than the retries that used to restart the chat.
  test.slow();
  let refused = 0;
  let down = false;
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/agents\//, (socket) => {
    if (down) {
      refused++;
      socket.close();
      return;
    }
    socket.connectToServer();
    sockets.push(socket);
  });
  await visit(page, "/bookings");
  // A new visitor gets the sample tickets with the first chat.
  await page.getByRole("button", { name: "Asistanı aç" }).first().click();
  await page.getByRole("button", { name: "İptal et" }).first().click();
  const approve = page.getByRole("button", { name: "Onayla ve iptal et" });
  await expect(approve).toBeVisible();
  const input = page.getByRole("textbox", { name: "Mesajınız", exact: true });
  await input.fill("taslak");

  down = true;
  for (const socket of sockets) await socket.close();
  await expect(log(page)).toContainText("Bağlantı koptu");
  await expect.poll(() => refused, { timeout: 30_000 }).toBeGreaterThanOrEqual(4);
  down = false;

  await expect(log(page)).not.toContainText("Bağlantı koptu", { timeout: 30_000 });
  await expect(input).toHaveValue("taslak");
  await expect(approve).toBeVisible();
  await expect(log(page).getByText(/^Siz: /)).toHaveCount(1);
});

test("says so when the visitor has to tick the bot check @phone", async ({ page }) => {
  // Cloudflare's test key that always asks.
  await page.route("**/api/session", (route) =>
    route.fulfill({ json: { data: { active: false, siteKey: "3x00000000000000000000FF" } } }),
  );
  await visit(page, "/");
  await page.getByRole("button", { name: "Asistanı aç" }).click();
  await expect(page.getByRole("status")).toContainText("aşağıdaki kutuyu işaretleyin");
});

test("starts a new conversation while keeping bookings and archiving the old one", async ({
  page,
}) => {
  await openChat(page);
  const newChat = page.getByRole("button", { name: "Yeni sohbet" });
  await expect(newChat).toHaveCount(0);

  await send(page, "Yarınki uçuşumda rötar var mı?");
  await expect(log(page)).toContainText("Uçuşunuz rötarlı görünüyor.");
  await expect(newChat).toBeVisible();

  await newChat.click();
  await expect(log(page)).toContainText("Merhaba.");
  await expect(log(page)).not.toContainText("Uçuşunuz rötarlı görünüyor.");
  await expect(newChat).toHaveCount(0);

  await send(page, "Biletlerimi göster");
  await expect(log(page)).toContainText("Biletlerinize bakıldı");

  // After reload, only the fresh conversation is shown and sample bookings remain intact.
  await visit(page, "/bookings");
  await expect(page.getByRole("heading", { level: 3 })).toHaveCount(3);
  await page.getByRole("button", { name: "Asistanı aç" }).first().click();
  await expect(log(page)).toContainText("Biletlerinize bakıldı");
  await expect(log(page)).not.toContainText("Uçuşunuz rötarlı görünüyor.");

  // Both conversations are preserved and readable separately in /admin.
  await visit(page, "/admin");
  await page.getByLabel("Şifre").fill("e2e-admin-password");
  await page.getByRole("button", { name: "Giriş yap" }).click();
  await expect(page.getByRole("heading", { name: "Konuşmalar" })).toBeVisible();
  const rows = page.locator("tbody tr");
  await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(2);

  await rows.nth(0).getByRole("link").click();
  await expect(page.getByRole("heading", { name: "Konuşma", exact: true })).toBeVisible();
  const firstText = await page.getByRole("main").innerText();
  await page.getByRole("link", { name: "Tüm konuşmalar" }).click();
  await expect(page.getByRole("heading", { name: "Konuşmalar", exact: true })).toBeVisible();
  await rows.nth(1).getByRole("link").click();
  await expect(page.getByRole("heading", { name: "Konuşma", exact: true })).toBeVisible();
  const secondText = await page.getByRole("main").innerText();
  // Each archived conversation holds only its own prompt, not the other's.
  const firstHasDelay = firstText.includes("Yarınki uçuşumda rötar var mı?");
  if (firstHasDelay) {
    expect(firstText).not.toContain("Biletlerimi göster");
    expect(secondText).toContain("Biletlerimi göster");
    expect(secondText).not.toContain("Yarınki uçuşumda rötar var mı?");
  } else {
    expect(firstText).toContain("Biletlerimi göster");
    expect(secondText).toContain("Yarınki uçuşumda rötar var mı?");
    expect(secondText).not.toContain("Biletlerimi göster");
  }
});
