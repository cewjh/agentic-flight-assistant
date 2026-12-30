import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Logo } from "../components/hands.tsx";
import { onOpenChat, type PageRequest } from "./bridge.ts";

const ChatPanel = lazy(() => import("./panel.tsx"));

/** The button in the corner and the panel it opens. Lives in the layout, so it survives navigation. */
export function ChatWidget() {
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState<PageRequest>();
  const button = useRef<HTMLButtonElement>(null);

  useEffect(
    () =>
      onOpenChat((text) => {
        setOpen(true);
        if (text) setRequest({ text });
      }),
    [],
  );

  if (open) {
    return (
      <Suspense>
        <ChatPanel
          request={request}
          onRequestSent={() => setRequest(undefined)}
          onClose={() => {
            setOpen(false);
            setRequest(undefined);
            requestAnimationFrame(() => button.current?.focus());
          }}
        />
      </Suspense>
    );
  }
  return (
    <button
      ref={button}
      type="button"
      onClick={() => setOpen(true)}
      className="fixed right-5 bottom-5 z-20 flex items-center gap-2.5 rounded-full bg-fener py-3 pr-5 pl-3.5 font-bold text-derin shadow-panel hover:bg-[#ffd566]"
    >
      <Logo className="size-7" />
      Asistana yazın
    </button>
  );
}
