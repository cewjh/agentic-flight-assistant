// The documents and server/domain/policy.ts must state the same numbers.
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { POLICY } from "../../../server/domain/policy.ts";
import { calculateRefund } from "../../../server/domain/refund.ts";
import { MINUTE_MS } from "../../../server/domain/time.ts";

const KB_DIR = new URL("../../../kb/", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, KB_DIR), "utf8");

const lira = (kurus: number) => `${(kurus / 100).toLocaleString("tr-TR")} TL`;
const examplePrice = 200_000;
const example = calculateRefund({
  pricePaid: examplePrice,
  fareType: "basic",
  delayMin: 0,
  flightCancelled: false,
});

const percent = `%${POLICY.basicCancelFeePercent} kesinti`;
const delay = `${POLICY.fullRefundDelayMin} dakika ve üzeri`;
const underDelay = `${POLICY.fullRefundDelayMin} dakikadan az`;
const cutoffHours = POLICY.changeCutoffMs / (60 * MINUTE_MS);
const cutoff = `${cutoffHours} saat kalana kadar`;
const underCutoff = `${cutoffHours} saatten az`;
const changeFee = `değişiklik ücreti ${lira(POLICY.basicChangeFee)}`;
const approval = `${POLICY.approvalTtlMs / MINUTE_MS} dakika içinde`;
const allowed = [
  percent,
  delay,
  underDelay,
  cutoff,
  underCutoff,
  changeFee,
  approval,
  lira(examplePrice),
  lira(example.refund),
];

// Documents about these rules may hold no number except the phrases above.
const RULE_DOCUMENTS: Record<string, string[]> = {
  "ucret-paketleri.md": [percent, changeFee],
  "iptal-ve-iade.md": [
    percent,
    delay,
    underDelay,
    cutoff,
    underCutoff,
    approval,
    lira(examplePrice),
    lira(example.refund),
  ],
  "tarih-degisikligi.md": [changeFee, delay, underDelay, cutoff, underCutoff, approval],
  "gecikme-ve-iptal-edilen-ucus.md": [delay, underDelay, cutoff],
  "iletisim-ve-asistan.md": [approval],
};

test("the policy values can be written as the documents write them", () => {
  expect(Number.isInteger(cutoffHours)).toBe(true);
  expect(POLICY.flexChangeFee).toBe(0);
  for (const file of ["ucret-paketleri.md", "tarih-degisikligi.md"]) {
    expect(read(file)).toMatch(/Flex[^\n]*ücretsiz|Tarih değişikliği ücretsiz/);
  }
});

test.each(Object.entries(RULE_DOCUMENTS))("%s states the numbers in the code", (file, required) => {
  const text = read(file);
  for (const phrase of required) expect(text).toContain(phrase);
  // Longest first, so a short phrase cannot break up a longer one.
  const rest = [...allowed]
    .sort((a, b) => b.length - a.length)
    .reduce((left, phrase) => left.replace(boundary(phrase), ""), text);
  expect(rest.split("\n").filter((line) => /\d/.test(line))).toEqual([]);
});

test("the rules name the right fare", () => {
  expect(read("iptal-ve-iade.md")).toContain(
    `Basic bilet iptal edilirse ödenen bilet ücretinden ${percent} yapılır`,
  );
  expect(read("iptal-ve-iade.md")).toContain("Flex bilet iptal edilirse kesinti yapılmaz");
  expect(read("tarih-degisikligi.md")).toContain(
    `Basic bilette tarih değişikliği için ${changeFee}`,
  );
  expect(read("tarih-degisikligi.md")).toContain("Flex bilette tarih değişikliği ücretsizdir");
});

/** The phrase, unless it is the tail of a longer number such as "1180 dakika". */
function boundary(phrase: string) {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\d.,])${escaped}`, "g");
}

test("no other document states a refund, fee or delay number", () => {
  const others = readdirSync(KB_DIR).filter(
    (file) => file.endsWith(".md") && !(file in RULE_DOCUMENTS),
  );
  for (const file of others) {
    const lines = read(file)
      .split("\n")
      .filter(
        (line) =>
          /\d\s*TL\b|%\s*\d/.test(line) ||
          (/\d/.test(line) && /iade|kesinti|değişiklik|değiştir|rötar|gecik|iptal/i.test(line)),
      );
    expect(lines, file).toEqual([]);
  }
});
