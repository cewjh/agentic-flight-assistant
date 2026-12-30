// AI Search REST calls for the knowledge base scripts. Run with `node --env-file=.env`.
import type { SearchNamespace } from "../server/kb/search.ts";

export type Item = {
  id: string;
  key: string;
  status: string;
  chunks_count?: number;
  metadata?: Record<string, unknown>;
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = process.env;
  if (!account || !token) {
    throw new Error("Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in .env");
  }
  const url = `https://api.cloudflare.com/client/v4/accounts/${account}/ai-search/namespaces/default/instances${path}`;
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (typeof init.body === "string") headers.set("Content-Type", "application/json");
  const response = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(60_000) });
  const body = (await response.json().catch(() => undefined)) as
    | { success?: boolean; result?: T; errors?: { code: number; message: string }[] }
    | undefined;
  if (!response.ok || !body?.success) {
    const detail = body?.errors?.map((e) => `${e.code} ${e.message}`).join("; ") ?? "no details";
    throw new ApiError(response.status, `AI Search ${response.status}: ${detail}`);
  }
  return body.result as T;
}

export async function listItems(instance: string): Promise<Item[]> {
  const items: Item[] = [];
  for (let page = 1; ; page++) {
    const batch = await api<Item[]>(`/${instance}/items?page=${page}&per_page=50`);
    items.push(...batch);
    if (batch.length < 50) return items;
  }
}

/** The REST API behind the shape of the Worker binding, so scripts run the real search code. */
export const restNamespace: SearchNamespace = {
  get: (name) => ({
    search: (request) => api(`/${name}/search`, { method: "POST", body: JSON.stringify(request) }),
  }),
};
