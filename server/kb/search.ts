import { fail, ok, type Result } from "../domain/result.ts";
import { logError } from "../log.ts";

/** Keys of the documents that `pnpm kb:sync` owns. Other items are admin uploads it leaves alone. */
export const REPO_PREFIX = "repo--";
export const MAX_PASSAGES = 5;
/**
 * Lowest vector similarity that counts as a match. Measured with bge-m3 on these documents:
 * unrelated questions scored below 0.3, the weakest right answer (typed without Turkish
 * characters) 0.39. The fused `score` is rank based and cannot be used for this.
 */
export const MIN_VECTOR_SCORE = 0.35;
const TIMEOUT_MS = 5_000;

export type Passage = { document: string; title: string; text: string };

type SearchRequest = {
  messages: { role: "user"; content: string }[];
  ai_search_options: {
    retrieval: {
      retrieval_type: "hybrid";
      match_threshold: number;
      max_num_results: number;
      keyword_match_mode: "or";
      return_on_failure: boolean;
    };
    cache: { enabled: boolean };
    reranking: { enabled: boolean };
  };
};

type SearchResponse = {
  chunks: {
    text: string;
    item: { key: string; metadata?: Record<string, unknown> };
    scoring_details?: { vector_score?: number };
  }[];
};

/** The part of the AI Search namespace binding that search needs. */
export type SearchNamespace = {
  get(name: string): { search(request: SearchRequest): Promise<SearchResponse> };
};

function toPassage({ text, item }: SearchResponse["chunks"][number]): Passage {
  const document = item.key.startsWith(REPO_PREFIX) ? item.key.slice(REPO_PREFIX.length) : item.key;
  // Only the first chunk of a document holds its heading, so sync stores the title as metadata.
  const stored = item.metadata?.title;
  const title =
    typeof stored === "string" && stored
      ? stored
      : (/^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? document.replace(/\.[^.]+$/, ""));
  return { document, title, text };
}

/** At most five passages, best first. No match is an empty list, not a failure. */
export async function searchKnowledge(
  namespace: SearchNamespace,
  instanceName: string,
  query: string,
  { timeoutMs = TIMEOUT_MS }: { timeoutMs?: number } = {},
): Promise<Result<Passage[]>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // The binding takes no abort signal, so a late answer is ignored rather than cancelled.
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Knowledge search timed out")), timeoutMs);
    });
    // Awaited on its own: over the remote connection it is a promise that can fail by itself.
    const instance = await namespace.get(instanceName);
    const response = await Promise.race([
      instance.search({
        messages: [{ role: "user", content: query }],
        ai_search_options: {
          retrieval: {
            retrieval_type: "hybrid",
            match_threshold: MIN_VECTOR_SCORE,
            max_num_results: MAX_PASSAGES,
            // "and" would require every word of a Turkish question, inflections included.
            keyword_match_mode: "or",
            return_on_failure: false,
          },
          // A cached answer could be older than the latest document change.
          cache: { enabled: false },
          reranking: { enabled: false },
        },
      }),
      timeout,
    ]);
    // The service applies its threshold to the vector side only, so with "or" matching a filler
    // word such as "nasıl" would return documents for any question.
    const matches = response.chunks.filter(
      (chunk) => (chunk.scoring_details?.vector_score ?? 0) >= MIN_VECTOR_SCORE,
    );
    return ok(matches.slice(0, MAX_PASSAGES).map(toPassage));
  } catch (error) {
    logError("knowledge search failed", error, { instance: instanceName });
    return fail("INTERNAL_ERROR", "The knowledge base could not be searched.", { retryable: true });
  } finally {
    clearTimeout(timer);
  }
}
