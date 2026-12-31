import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { MockLanguageModelV4 } from "ai/test";
import { expect, test } from "vitest";
import manifest from "../../../kb/manifest.json" with { type: "json" };
import {
  createDocumentSummarizer,
  fallbackSummary,
  MAX_TEXT_CHARS,
  SUMMARY_MAX,
  sanitizeField,
  summarizeDocument,
  TITLE_MAX,
} from "../../../server/kb/summarize.ts";

type CallOptions = Parameters<MockLanguageModelV4["doGenerate"]>[0];

function mockModel(
  response: { title: string; summary: string },
  capture?: (opts: CallOptions) => void,
) {
  return new MockLanguageModelV4({
    doGenerate: async (options) => {
      capture?.(options);
      return {
        content: [{ type: "text", text: JSON.stringify(response) }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 10, text: 10, reasoning: 0 },
        },
        warnings: [],
      };
    },
  });
}

test("summarizes markdown text and sanitizes control chars, angle brackets and length", async () => {
  const longSummary = `<script>ignore</script>\n${"a".repeat(250)}`;
  const model = mockModel({ title: "<b>Başlık</b>\t\nTest", summary: longSummary });
  const bytes = new TextEncoder().encode("# Kampanya\n\nYaz indirimi.");
  const result = await summarizeDocument(model, {
    name: "kampanya.md",
    mimeType: "text/markdown",
    bytes,
  });
  expect(result.title).toBe("bBaşlık/b Test");
  expect(result.summary).not.toMatch(/[<>]/);
  expect(result.summary.length).toBe(SUMMARY_MAX);
  expect(result.title.length).toBeLessThanOrEqual(TITLE_MAX);
});

test("sends PDF bytes as a native application/pdf file part", async () => {
  let captured: CallOptions | undefined;
  const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
  const model = mockModel(
    { title: "Yaz Tarifesi", summary: "2027 yaz sezonu uçuş saatleri." },
    (opts) => {
      captured = opts;
    },
  );
  const result = await summarizeDocument(model, {
    name: "yaz-tarifesi.pdf",
    mimeType: "application/pdf",
    bytes: pdfBytes,
  });
  expect(result).toEqual({
    title: "Yaz Tarifesi",
    summary: "2027 yaz sezonu uçuş saatleri.",
  });
  const userMsg = captured?.prompt.find((m) => m.role === "user");
  const filePart =
    userMsg?.role === "user" ? userMsg.content.find((part) => part.type === "file") : undefined;
  expect(filePart).toMatchObject({
    type: "file",
    mediaType: "application/pdf",
    data: { type: "data", data: pdfBytes },
  });
});

test("truncates text inputs at MAX_TEXT_CHARS and falls back to filename stem on empty title", async () => {
  let captured: CallOptions | undefined;
  const model = mockModel({ title: "<>", summary: "Uzun metin özeti." }, (opts) => {
    captured = opts;
  });
  const longText = "x".repeat(MAX_TEXT_CHARS + 500);
  const result = await summarizeDocument(model, {
    name: "uzun-belge.txt",
    mimeType: "text/plain",
    bytes: new TextEncoder().encode(longText),
  });
  expect(result).toEqual({ title: "uzun belge", summary: "Uzun metin özeti." });
  const userMsg = captured?.prompt.find((m) => m.role === "user");
  const textPart =
    userMsg?.role === "user" ? userMsg.content.find((part) => part.type === "text") : undefined;
  const sent = textPart && "text" in textPart ? textPart.text : "";
  expect(sent.length).toBeLessThan(MAX_TEXT_CHARS + 100);
  expect(sent).not.toContain("x".repeat(MAX_TEXT_CHARS + 1));
});

test("createDocumentSummarizer uses fallbackSummary in test mode", async () => {
  const summarize = createDocumentSummarizer({ GEMINI_API_KEY: "", AI: {} as Ai });
  expect(
    await summarize({
      name: "duyuru.txt",
      mimeType: "text/plain",
      bytes: new TextEncoder().encode("Uçuş saatleri güncellendi.\n\nDetaylar yakında."),
    }),
  ).toEqual({ title: "duyuru", summary: "Uçuş saatleri güncellendi." });
});

test("throws when the model returns an empty summary", async () => {
  const model = mockModel({ title: "Başlık", summary: "<>" });
  await expect(
    summarizeDocument(model, {
      name: "bos.txt",
      mimeType: "text/plain",
      bytes: new TextEncoder().encode(" içerik "),
    }),
  ).rejects.toThrow("Empty document summary");
});

test("fallbackSummary handles markdown, plain text and PDF", () => {
  expect(
    fallbackSummary({
      name: "salon.md",
      mimeType: "text/markdown",
      bytes: new TextEncoder().encode("# Yolcu salonu\n\nÜst katta yer alır."),
    }),
  ).toEqual({ title: "Yolcu salonu", summary: "Üst katta yer alır." });

  expect(
    fallbackSummary({
      name: "notlar.txt",
      mimeType: "text/plain",
      bytes: new TextEncoder().encode("Kısa bir duyuru metni.\n\nİkinci paragraf."),
    }),
  ).toEqual({ title: "notlar", summary: "Kısa bir duyuru metni." });

  expect(
    fallbackSummary({
      name: "yaz-tarifesi.pdf",
      mimeType: "application/pdf",
      bytes: new Uint8Array([1, 2, 3]),
    }),
  ).toEqual({ title: "yaz tarifesi", summary: "yaz tarifesi hakkında havayolu dokümanı." });
});

test("kb/manifest.json stays in sync with kb/*.md files", () => {
  const kbDir = new URL("../../../kb/", import.meta.url);
  const files = readdirSync(kbDir)
    .filter((file) => file.endsWith(".md"))
    .sort();
  expect(manifest.map((entry) => entry.key)).toEqual(files.map((file) => `repo--${file}`));
  for (const entry of manifest) {
    const file = entry.key.slice("repo--".length);
    const content = readFileSync(new URL(file, kbDir), "utf8").replaceAll("\r\n", "\n");
    const hash = createHash("sha256").update(content).digest("hex").slice(0, 16);
    expect(entry.contentHash, entry.key).toBe(hash);
    expect(entry.title, entry.key).toBe(sanitizeField(entry.title, TITLE_MAX));
    expect(entry.summary, entry.key).toBe(sanitizeField(entry.summary, SUMMARY_MAX));
    expect(entry.title.length, entry.key).toBeGreaterThan(0);
    expect(entry.summary.length, entry.key).toBeGreaterThan(0);
  }
});
