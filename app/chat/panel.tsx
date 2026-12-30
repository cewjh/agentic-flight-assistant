import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRevalidator } from "react-router";
import { Logo } from "../components/hands.tsx";
import type { PageRequest } from "./bridge.ts";
import { Conversation } from "./conversation.tsx";
import { ensureSession, isSessionGone } from "./session.ts";

const focusOnMount = (element: HTMLElement | null) => element?.focus();

function Connecting({ children = "Bağlanıyor…" }: { children?: string }) {
  return (
    <p className="p-4 text-muted" role="status">
      {children}
    </p>
  );
}

/** Loaded on first use, so the site itself stays light. */
export default function ChatPanel({
  request,
  onRequestSent,
  onClose,
}: {
  request?: PageRequest;
  onRequestSent: () => void;
  onClose: () => void;
}) {
  const [session, setSession] = useState<"opening" | "ready" | "failed">("opening");
  const [mustConfirm, setMustConfirm] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const check = useRef<HTMLDivElement>(null);
  const { revalidate } = useRevalidator();

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` repeats the check
  useEffect(() => {
    if (!check.current) return;
    const abort = new AbortController();
    ensureSession(check.current, abort.signal, setMustConfirm)
      .then(({ isNew }) => {
        // A new session comes with sample tickets, which the page shows even if the chat is closed.
        if (isNew) revalidate();
        if (!abort.signal.aborted) setSession("ready");
      })
      .catch(() => abort.signal.aborted || setSession("failed"));
    return () => abort.abort();
  }, [attempt]);

  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    // On a phone the panel covers the page, so the keyboard must not reach what is behind it.
    const isFullScreen = matchMedia("(max-width: 639px)");
    const behind = Array.from(panel.current?.parentElement?.children ?? []).filter(
      (element): element is HTMLElement =>
        element instanceof HTMLElement && element !== panel.current,
    );
    const update = () => {
      for (const element of behind) element.inert = isFullScreen.matches;
    };
    update();
    isFullScreen.addEventListener("change", update);
    return () => {
      isFullScreen.removeEventListener("change", update);
      for (const element of behind) element.inert = false;
    };
  }, []);

  const connect = useCallback(() => {
    setSession("opening");
    setMustConfirm(false);
    setAttempt((n) => n + 1);
  }, []);
  // Starting over throws the draft away, so it happens only when the session has really ended.
  // In any other outage the socket keeps trying on its own.
  const checkSession = useCallback(async () => {
    if (await isSessionGone()) connect();
  }, [connect]);

  return (
    <section
      ref={panel}
      aria-label="Yelkovan asistanı"
      onKeyDown={(event) => event.key === "Escape" && onClose()}
      className="fixed inset-0 z-20 flex flex-col overflow-clip bg-white shadow-panel sm:inset-auto sm:right-5 sm:bottom-5 sm:h-[min(44rem,calc(100dvh-2.5rem))] sm:w-105 sm:rounded-card"
    >
      <header className="on-dark flex items-center gap-2.5 bg-deep px-4 py-3 text-white">
        <Logo className="size-7 text-accent" />
        <h2 className="text-base text-white">Yelkovan asistanı</h2>
        <button
          type="button"
          onClick={onClose}
          className="ml-auto rounded-control px-3 py-1.5 font-semibold hover:bg-white/10"
        >
          Kapat
        </button>
      </header>
      {session === "ready" ? (
        <Suspense fallback={<Connecting />}>
          <Conversation request={request} onRequestSent={onRequestSent} onRefused={checkSession} />
        </Suspense>
      ) : (
        <div className="grow">
          {session === "opening" ? (
            <Connecting>
              {mustConfirm ? "Sohbete başlamak için aşağıdaki kutuyu işaretleyin." : undefined}
            </Connecting>
          ) : (
            <div className="p-4" role="alert">
              <p>
                Asistana bağlanılamadı. İnternet bağlantınızı kontrol edin; reklam engelleyici
                kullanıyorsanız bu site için kapatın.
              </p>
              <button
                type="button"
                ref={focusOnMount}
                onClick={connect}
                className="mt-3 rounded-control bg-ocean px-4 py-2.5 font-bold text-white hover:bg-deep"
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
