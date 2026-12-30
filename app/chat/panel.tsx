import { Suspense, useEffect, useRef, useState } from "react";
import { useRevalidator } from "react-router";
import { Logo } from "../components/hands.tsx";
import { Conversation } from "./conversation.tsx";
import { ensureSession } from "./session.ts";

function Connecting({ children = "Bağlanıyor…" }: { children?: string }) {
  return (
    <p className="p-4 text-gri" role="status">
      {children}
    </p>
  );
}

/** Loaded on first use, so the site itself stays light. */
export default function ChatPanel({
  request,
  onClose,
}: {
  request?: { id: number; text: string };
  onClose: () => void;
}) {
  const [session, setSession] = useState<"opening" | "ready" | "failed">("opening");
  const [attempt, setAttempt] = useState(0);
  const check = useRef<HTMLDivElement>(null);
  const { revalidate } = useRevalidator();

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` repeats the check
  useEffect(() => {
    if (!check.current) return;
    const abort = new AbortController();
    ensureSession(check.current, abort.signal)
      .then(({ isNew }) => {
        if (abort.signal.aborted) return;
        setSession("ready");
        // A new session comes with sample tickets.
        if (isNew) revalidate();
      })
      .catch(() => abort.signal.aborted || setSession("failed"));
    return () => abort.abort();
  }, [attempt]);

  return (
    <section
      aria-label="Yelkovan asistanı"
      onKeyDown={(event) => event.key === "Escape" && onClose()}
      className="fixed inset-0 z-20 flex flex-col overflow-clip bg-white shadow-panel sm:inset-auto sm:right-5 sm:bottom-5 sm:h-[min(44rem,calc(100dvh-2.5rem))] sm:w-105 sm:rounded-kart"
    >
      <header className="on-dark flex items-center gap-2.5 bg-derin px-4 py-3 text-white">
        <Logo className="size-7 text-fener" />
        <h2 className="text-base text-white">Yelkovan asistanı</h2>
        <button
          type="button"
          onClick={onClose}
          className="ml-auto rounded-kontrol px-3 py-1.5 font-semibold hover:bg-white/10"
        >
          Kapat
        </button>
      </header>
      {session === "ready" ? (
        <Suspense fallback={<Connecting />}>
          <Conversation request={request} />
        </Suspense>
      ) : (
        <div className="grow">
          {session === "opening" ? (
            <Connecting />
          ) : (
            <div className="p-4" role="alert">
              <p>
                Asistana bağlanılamadı. İnternet bağlantınızı kontrol edin; reklam engelleyici
                kullanıyorsanız bu site için kapatın.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSession("opening");
                  setAttempt((n) => n + 1);
                }}
                className="mt-3 rounded-kontrol bg-deniz px-4 py-2.5 font-bold text-white hover:bg-derin"
              >
                Yeniden bağlan
              </button>
            </div>
          )}
          <div ref={check} className="px-4" />
        </div>
      )}
    </section>
  );
}
