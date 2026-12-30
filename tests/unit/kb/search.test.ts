import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  MAX_PASSAGES,
  MIN_VECTOR_SCORE,
  type SearchNamespace,
  searchKnowledge,
} from "../../../server/kb/search.ts";

type Search = ReturnType<SearchNamespace["get"]>["search"];

function fakeNamespace(search: Search) {
  const get = vi.fn((_name: string) => ({ search }));
  return { get };
}

const chunk = (key: string, text: string, vectorScore?: number, title?: string) => ({
  text,
  item: { key, metadata: title ? { title } : {} },
  scoring_details: vectorScore === undefined ? {} : { vector_score: vectorScore },
});

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test("maps chunks to passages and hides the repo prefix", async () => {
  const search = vi.fn<Search>(async () => ({
    chunks: [
      chunk("repo--bagaj.md", "8 kg", 0.7, "Bagaj kuralları"),
      chunk("yuklenen.md", "# Kayıp eşya\n\nDanışma.", 0.5),
      chunk("notlar.txt", "başlıksız", 0.5),
    ],
  }));
  const namespace = fakeNamespace(search);

  expect(await searchKnowledge(namespace, "kb-dev", "bavul")).toEqual({
    ok: true,
    data: [
      { document: "bagaj.md", title: "Bagaj kuralları", text: "8 kg" },
      { document: "yuklenen.md", title: "Kayıp eşya", text: "# Kayıp eşya\n\nDanışma." },
      { document: "notlar.txt", title: "notlar", text: "başlıksız" },
    ],
  });
  expect(namespace.get).toHaveBeenCalledWith("kb-dev");
  expect(search.mock.calls[0]?.[0]).toMatchObject({
    messages: [{ role: "user", content: "bavul" }],
    ai_search_options: {
      retrieval: { max_num_results: MAX_PASSAGES, match_threshold: MIN_VECTOR_SCORE },
      cache: { enabled: false },
      reranking: { enabled: false },
    },
  });
});

test("returns at most five passages", async () => {
  const chunks = Array.from({ length: 8 }, (_, i) => chunk(`repo--${i}.md`, "x", 0.6));
  const result = await searchKnowledge(
    fakeNamespace(async () => ({ chunks })),
    "kb",
    "soru",
  );
  expect(result.ok && result.data.map((p) => p.document)).toEqual([
    "0.md",
    "1.md",
    "2.md",
    "3.md",
    "4.md",
  ]);
});

test("drops weak and keyword-only hits, so no match is an empty success", async () => {
  const chunks = [chunk("repo--a.md", "x", MIN_VECTOR_SCORE - 0.01), chunk("repo--b.md", "x")];
  expect(
    await searchKnowledge(
      fakeNamespace(async () => ({ chunks })),
      "kb",
      "mercimek çorbası",
    ),
  ).toEqual({ ok: true, data: [] });
});

test.each([
  ["rejects", async () => Promise.reject(new Error("503"))],
  [
    "throws",
    () => {
      throw new Error("no binding");
    },
  ],
])("is a retryable failure when the service %s", async (_, search) => {
  expect(await searchKnowledge(fakeNamespace(search), "kb", "soru")).toMatchObject({
    ok: false,
    code: "INTERNAL_ERROR",
    retryable: true,
  });
});

test("gives up after five seconds", async () => {
  vi.useFakeTimers();
  const pending = searchKnowledge(
    fakeNamespace(() => new Promise(() => {})),
    "kb",
    "soru",
  );
  let settled = false;
  void pending.then(() => {
    settled = true;
  });
  await vi.advanceTimersByTimeAsync(4_999);
  expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(await pending).toMatchObject({ ok: false, retryable: true });
});
