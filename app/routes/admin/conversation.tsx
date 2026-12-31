import { env } from "cloudflare:workers";
import { getAgentByName } from "agents";
import { isToolUIPart, type UIMessage } from "ai";
import { Link } from "react-router";
import { conversationExists } from "../../../server/admin/activity.ts";
import { requireAdmin } from "../../../server/admin/auth.ts";
import { createDb } from "../../../server/db/client.ts";
import { RichText } from "../../chat/rich-text.tsx";
import type { Route } from "./+types/conversation";

type Entry =
  | { kind: "text"; role: "user" | "assistant"; text: string }
  | { kind: "tool"; name: string; state: string; input: string; output: string };

const json = (value: unknown) => (value === undefined ? "" : JSON.stringify(value, null, 2));

function toEntries(messages: UIMessage[]): Entry[] {
  return messages.flatMap(({ role, parts }) =>
    parts.flatMap((part): Entry[] => {
      if (part.type === "text" && role !== "system")
        return [{ kind: "text", role, text: part.text }];
      if (!isToolUIPart(part)) return [];
      return [
        {
          kind: "tool",
          name: part.type.replace("tool-", ""),
          state: part.state,
          input: json(part.input),
          output: json(part.output ?? part.errorText),
        },
      ];
    }),
  );
}

export async function loader({ request, params }: Route.LoaderArgs) {
  await requireAdmin(request, env, Date.now());
  // Asking for an unknown agent would create it.
  if (!(await conversationExists(createDb(env.DB), params.id))) {
    throw new Response("Not found", { status: 404 });
  }
  const agent = await getAgentByName(env.FlightAgent, params.id);
  const messages = (await agent.conversation()) as unknown as UIMessage[];
  return { entries: toEntries(messages) };
}

const STATES: Record<string, string> = {
  "approval-requested": "onay bekliyor",
  "output-denied": "kullanıcı vazgeçti",
  "output-error": "hata",
};

export default function Conversation({ loaderData }: Route.ComponentProps) {
  return (
    <>
      <Link to="/admin" className="font-semibold text-ocean underline underline-offset-4">
        Tüm konuşmalar
      </Link>
      <h1 className="mt-4 text-2xl">Konuşma</h1>
      {loaderData.entries.length === 0 && <p className="mt-6">Bu oturumda kayıtlı mesaj yok.</p>}
      <ol className="mt-8 max-w-180 space-y-5">
        {loaderData.entries.map((entry, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list
          <li key={i}>
            {entry.kind === "text" ? (
              <div
                className={
                  entry.role === "user"
                    ? "ml-auto w-fit max-w-[85%] rounded-card bg-surface px-4 py-3"
                    : ""
                }
              >
                <p className="text-sm text-muted">
                  {entry.role === "user" ? "Ziyaretçi" : "Asistan"}
                </p>
                <RichText text={entry.text} />
              </div>
            ) : (
              <details className="border-line border-l-3 pl-4">
                <summary className="cursor-pointer">
                  <strong>{entry.name}</strong>
                  {STATES[entry.state] && (
                    <span className="ml-2 text-muted">{STATES[entry.state]}</span>
                  )}
                </summary>
                {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling area needs the keyboard */}
                <pre tabIndex={0} className="mt-2 max-h-80 overflow-auto bg-surface p-3 text-sm">
                  {entry.input}
                  {entry.output && `\n\n${entry.output}`}
                </pre>
              </details>
            )}
          </li>
        ))}
      </ol>
    </>
  );
}
