import { useAgentChat } from "@cloudflare/ai-chat/react";
import { useAgent } from "agents/react";
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useRevalidator } from "react-router";
import { ApprovalCard } from "./approval.tsx";
import { DataCards } from "./cards.tsx";
import { errorText, toolLabel } from "./labels.ts";
import { RichText } from "./rich-text.tsx";
import { type ChatMessage, isToolPart, isWritePart, type ToolPart } from "./types.ts";

const STARTERS = [
  "Yarınki uçuşumda rötar var mı?",
  "İzmir’e bilet bakıyorum",
  "Biletimi iptal edersem ne kadar iade alırım?",
];

const DOT = {
  running: "animate-pulse bg-deniz",
  done: "bg-iyi",
  failed: "bg-hata",
  declined: "bg-gri",
};

function StatusLine({ part }: { part: ToolPart }) {
  const { text, state } = toolLabel(part);
  return (
    <p className="flex items-center gap-2 text-sm text-gri">
      <span className={`size-2 shrink-0 rounded-full ${DOT[state]}`} aria-hidden="true" />
      {text}
    </p>
  );
}

type Handlers = {
  onAnswer: (approvalId: string, approved: boolean) => void;
  onPick?: (text: string) => void;
};

function AssistantMessage({ message, onAnswer, onPick }: { message: ChatMessage } & Handlers) {
  const tools = message.parts.filter(isToolPart);
  // Only the last lookup is worth cards; the ones before it were steps on the way. Documents have
  // no card, so reading one does not take the place of the flights.
  const last = tools.findLast((part) => part.type !== "tool-search_knowledge");
  return (
    <div className="space-y-3">
      {message.parts.map((part, i) => {
        if (part.type === "text") {
          // biome-ignore lint/suspicious/noArrayIndexKey: parts are only appended
          return part.text.trim() ? <RichText key={i} text={part.text} /> : null;
        }
        if (!isToolPart(part)) return null;
        const waits = part.state === "approval-requested";
        return (
          <div key={part.toolCallId} className="space-y-2">
            {!waits && <StatusLine part={part} />}
            {isWritePart(part) && "approval" in part && part.approval && (
              <ApprovalCard part={part} onAnswer={onAnswer} />
            )}
            {part === last && <DataCards part={part} onPick={onPick} />}
          </div>
        );
      })}
    </div>
  );
}

/** Follows the newest text until the reader scrolls up. */
function useStickToEnd(content: unknown) {
  const list = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs whenever the content changes
  useEffect(() => {
    if (follow.current) list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [content]);
  useEffect(() => {
    const element = list.current;
    const inner = element?.firstElementChild;
    if (!element || !inner) return;
    // Cards load after their message and make it taller.
    const observer = new ResizeObserver(() => {
      if (follow.current) element.scrollTo({ top: element.scrollHeight });
    });
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);
  const onScroll = () => {
    const { scrollHeight = 0, scrollTop = 0, clientHeight = 0 } = list.current ?? {};
    follow.current = scrollHeight - scrollTop - clientHeight < 60;
  };
  return { list, onScroll, followAgain: () => (follow.current = true) };
}

/** Writes that changed a booking, or may have because they were cut off. */
const writesDone = (messages: ChatMessage[]) =>
  messages
    .flatMap((message) => message.parts)
    .filter(
      (part) =>
        isToolPart(part) &&
        isWritePart(part) &&
        ((part.state === "output-available" && part.output.ok) ||
          (part.state === "output-error" && part.approval?.approved)),
    ).length;

export function Conversation({
  request,
}: {
  /** A message from the page that should be sent, with a number that is new for each request. */
  request?: { id: number; text: string };
}) {
  const [connected, setConnected] = useState(false);
  const agent = useAgent({
    agent: "flight-agent",
    name: "me",
    onOpen: () => setConnected(true),
    onClose: () => setConnected(false),
  });
  const chat = useAgentChat<unknown, ChatMessage>({ agent });
  const { messages, isStreaming, status, error } = chat;
  const busy = isStreaming || status === "submitted" || chat.isRecovering;
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const { list, onScroll, followAgain } = useStickToEnd(messages);

  const send = (text: string) => {
    if (busy || !text.trim()) return;
    followAgain();
    chat.sendMessage({ text: text.trim() });
  };

  const handled = useRef(0);
  useEffect(() => {
    if (!request || !connected || request.id === handled.current) return;
    handled.current = request.id;
    // While an answer is coming the text waits in the input instead of being lost.
    if (busy) setDraft(request.text);
    else send(request.text);
  });
  useEffect(() => input.current?.focus(), []);

  // "Biletlerim" and the board show the change as soon as it is made.
  const { revalidate } = useRevalidator();
  const done = writesDone(messages);
  const seen = useRef(done);
  useEffect(() => {
    if (done > seen.current) revalidate();
    seen.current = done;
  }, [done, revalidate]);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (busy) return;
    send(draft);
    setDraft("");
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  const lastPart = messages.at(-1)?.parts.at(-1);
  const shows =
    messages.at(-1)?.role === "assistant" &&
    lastPart &&
    ((lastPart.type === "text" && lastPart.text) ||
      (isToolPart(lastPart) && toolLabel(lastPart).state === "running"));
  const problem = error && !busy ? errorText(error.message) : undefined;

  return (
    <>
      <div
        ref={list}
        onScroll={onScroll}
        className="relative grow overflow-y-auto overscroll-contain"
      >
        <div className="space-y-5 px-4 py-5" role="log" aria-live="polite" aria-busy={busy}>
          {messages.length === 0 && (
            <div>
              <p>
                Merhaba. Uçuş arayabilir, biletlerinizi gösterebilir, bilet alabilir, değiştirebilir
                veya iptal edebilirim.
              </p>
              <p className="mt-3 text-sm text-gri">
                Bu bir demo: gerçek kişisel bilgi yazmayın. Sohbetler kaydedilir ve 7 gün
                kullanılmayınca silinir.
              </p>
              <ul className="mt-4 space-y-2">
                {STARTERS.map((text) => (
                  <li key={text}>
                    <button
                      type="button"
                      onClick={() => send(text)}
                      className="text-left font-semibold text-deniz underline underline-offset-4 hover:text-derin"
                    >
                      {text}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {messages.map((message) =>
            message.role === "user" ? (
              <p
                key={message.id}
                className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-kart bg-kopuk px-4 py-2.5 wrap-anywhere"
              >
                <span className="sr-only">Siz: </span>
                {message.parts.map((part) => (part.type === "text" ? part.text : "")).join("")}
              </p>
            ) : (
              <AssistantMessage
                key={message.id}
                message={message}
                onAnswer={(id, approved) => {
                  followAgain();
                  chat.addToolApprovalResponse({ id, approved });
                }}
                onPick={busy ? undefined : send}
              />
            ),
          )}
          {busy && !shows && (
            <p className="flex items-center gap-2 text-sm text-gri">
              <span className={`size-2 rounded-full ${DOT.running}`} aria-hidden="true" />
              Düşünüyor…
            </p>
          )}
          {problem && (
            <div role="alert" className="border-hata border-l-3 pl-3">
              <p>{problem.text}</p>
              {problem.canRetry && (
                <button
                  type="button"
                  onClick={() => chat.regenerate()}
                  className="mt-1 font-semibold text-deniz underline underline-offset-4"
                >
                  Tekrar dene
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <form onSubmit={submit} className="flex items-end gap-2 border-cizgi border-t p-3">
        <textarea
          ref={input}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          rows={1}
          maxLength={2000}
          aria-label="Mesajınız"
          placeholder="Mesajınızı yazın"
          className="field-sizing-content max-h-32 min-h-11 grow resize-none rounded-kontrol border border-gri px-3 py-2.5"
        />
        {busy ? (
          <button
            type="button"
            onClick={() => chat.stop()}
            className="h-11 rounded-kontrol border border-deniz px-4 font-semibold text-deniz hover:bg-kopuk"
          >
            Durdur
          </button>
        ) : (
          <button
            type="submit"
            disabled={!draft.trim()}
            className="h-11 rounded-kontrol bg-deniz px-4 font-bold text-white hover:bg-derin disabled:bg-gri"
          >
            Gönder
          </button>
        )}
      </form>
    </>
  );
}
