import { env } from "cloudflare:workers";
import { useEffect, useRef } from "react";
import { Form, useNavigation, useRevalidator } from "react-router";
import { requireAdmin } from "../../../server/admin/auth.ts";
import { createDb } from "../../../server/db/client.ts";
import { createDbCatalogStore } from "../../../server/kb/catalog.ts";
import {
  ACCEPTED,
  deleteDocument,
  KB_INSTANCE,
  listDocuments,
  MAX_FILE_BYTES,
  uploadDocument,
} from "../../../server/kb/documents.ts";
import { createDocumentSummarizer } from "../../../server/kb/summarize.ts";
import { logError } from "../../../server/log.ts";
import type { Route } from "./+types/documents";
import { buttonClass, Table } from "./parts.tsx";

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request, env, Date.now());
  const catalog = createDbCatalogStore(createDb(env.DB));
  try {
    // Awaited on its own: over the remote connection it is a promise that can fail by itself.
    const store = await env.AI_SEARCH.get(KB_INSTANCE);
    return {
      documents: await listDocuments(store, catalog),
      accepted: ACCEPTED,
    };
  } catch (error) {
    logError("documents not listed", error);
    return { documents: null, accepted: ACCEPTED };
  }
}

export async function action({ request }: Route.ActionArgs) {
  await requireAdmin(request, env, Date.now());
  // Reading the form puts all of it into memory.
  if (Number(request.headers.get("Content-Length") ?? Infinity) > MAX_FILE_BYTES + 100_000) {
    return { ok: false, message: "Dosya çok büyük. En fazla 2 MB olabilir." };
  }
  const form = await request.formData();
  const catalog = createDbCatalogStore(createDb(env.DB));
  try {
    // Awaited on its own: over the remote connection it is a promise that can fail by itself.
    const store = await env.AI_SEARCH.get(KB_INSTANCE);
    const id = form.get("delete");
    if (typeof id === "string") {
      const result = await deleteDocument(store, catalog, id);
      return result.ok
        ? { ok: true, message: "Doküman silindi. Aramadan çıkması bir dakikayı bulabilir." }
        : { ok: false, message: "Depodan gelen dokümanlar buradan silinemez." };
    }
    const file = form.get("file");
    const result =
      file instanceof File
        ? await uploadDocument(store, catalog, file, createDocumentSummarizer(env))
        : undefined;
    if (result?.ok) {
      return { ok: true, message: `${result.data.name} yüklendi, şimdi işleniyor.` };
    }
    if (result && result.code === "SUMMARY_FAILED") {
      return { ok: false, message: "Doküman özeti oluşturulamadı. Lütfen tekrar deneyin." };
    }
    return { ok: false, message: "Dosya yüklenmedi. Boş olmayan, en fazla 2 MB bir dosya seçin." };
  } catch (error) {
    logError("document change failed", error);
    return { ok: false, message: "Bilgi tabanına ulaşılamadı. Tekrar deneyin." };
  }
}

const STATUS = {
  ready: ["Aramada", "text-success"],
  indexing: ["İşleniyor", "text-warning"],
  failed: ["İşlenemedi", "text-danger"],
} as const;

export default function Documents({ loaderData, actionData }: Route.ComponentProps) {
  const { documents, accepted } = loaderData;
  const busy = useNavigation().state !== "idle";
  const { revalidate } = useRevalidator();
  const form = useRef<HTMLFormElement>(null);

  // A new document is listed after a few seconds, and is searchable once it has been processed.
  const waiting = documents?.some((document) => document.status === "indexing") ?? false;
  useEffect(() => {
    if (!waiting && !actionData?.ok) return;
    const timer = setInterval(revalidate, 5000);
    const stop = setTimeout(() => clearInterval(timer), 90_000);
    return () => {
      clearInterval(timer);
      clearTimeout(stop);
    };
  }, [waiting, actionData, revalidate]);
  useEffect(() => {
    if (actionData?.ok) form.current?.reset();
  }, [actionData]);

  return (
    <>
      <h1 className="text-2xl">Dokümanlar</h1>
      <p className="mt-3 max-w-[70ch]">
        Asistan kural ve bilgi sorularını bu dokümanlarda arayıp cevaplar. Aynı adla yüklenen dosya
        eskisinin yerine geçer.
      </p>
      <Form
        ref={form}
        method="post"
        encType="multipart/form-data"
        className="mt-6 flex flex-wrap items-end gap-4"
      >
        <div>
          <label htmlFor="file" className="block font-semibold">
            Yeni doküman ({accepted.join(", ")})
          </label>
          <input
            id="file"
            name="file"
            type="file"
            accept={accepted.join(",")}
            required
            className="mt-1 max-w-full file:mr-4 file:rounded-control file:border file:border-ocean file:bg-white file:px-4 file:py-2 file:font-semibold file:text-ocean"
          />
        </div>
        <button type="submit" disabled={busy} className={buttonClass}>
          Yükle
        </button>
      </Form>
      <p
        role="status"
        className={`mt-3 min-h-6 ${actionData?.ok ? "text-success" : "text-danger"}`}
      >
        {actionData?.message}
      </p>
      {documents === null ? (
        <p className="mt-4 text-danger">Bilgi tabanına ulaşılamadı. Sayfayı yenileyin.</p>
      ) : (
        <Table head={["Başlık", "Özet", "Dosya", "Durum", ""]}>
          {documents.map((document) => (
            <tr key={document.id}>
              <td className="font-semibold">{document.title}</td>
              <td className="max-w-[42ch] text-sm text-muted">{document.summary || "—"}</td>
              <td>{document.name}</td>
              <td className={STATUS[document.status][1]}>{STATUS[document.status][0]}</td>
              <td>
                {document.fromRepo ? (
                  <span className="text-sm whitespace-nowrap text-muted">Depodan gelir</span>
                ) : (
                  <Form
                    method="post"
                    onSubmit={(event) => {
                      if (!confirm(`${document.name} silinsin mi? Bu geri alınamaz.`)) {
                        event.preventDefault();
                      }
                    }}
                  >
                    <button
                      type="submit"
                      name="delete"
                      value={document.id}
                      disabled={busy}
                      className="font-semibold text-danger underline underline-offset-4"
                    >
                      Sil
                    </button>
                  </Form>
                )}
              </td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
