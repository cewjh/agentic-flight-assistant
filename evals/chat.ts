// Talks to the running site the way the browser does: guest session, socket, approval cards.
import type { EvalState } from "../server/agent/eval-hooks.ts";
import type { PendingActionView } from "../server/domain/pending-actions.ts";
import { BASE } from "./server.ts";

export type ToolCall = {
  name: string;
  input: Record<string, unknown>;
  state: string;
  output?: { ok: boolean; data?: unknown };
};
export type Turn = { user: string; text: string; tools: ToolCall[]; card?: PendingActionView };

/** The model or the network failed, which says nothing about the agent's decisions. */
export class ServiceError extends Error {}
/** The free quota for today is used up, so more scenarios would only fail the same way. */
export class QuotaError extends Error {}

type Part = {
  type: string;
  text?: string;
  toolCallId?: string;
  state?: string;
  input?: Record<string, unknown>;
  output?: ToolCall["output"];
};

const TURN_TIMEOUT_MS = 90_000;
const CHAT = `${BASE}/agents/flight-agent/me`;

function errorOf(body: string | undefined): string | undefined {
  const chunk = body ? JSON.parse(body) : undefined;
  return chunk?.type === "error" ? chunk.errorText : undefined;
}

export const readState = async (): Promise<EvalState> =>
  (await fetch(`${BASE}/__eval/state`)).json() as Promise<EvalState>;

export class Visitor {
  readonly turns: Turn[] = [];

  private constructor(
    private readonly cookie: string,
    private readonly socket: WebSocket,
    readonly sessionId: string,
  ) {}

  static async arrive(): Promise<Visitor> {
    const before = new Set((await readState()).bookings.map((booking) => booking.sessionId));
    const response = await fetch(`${BASE}/api/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE },
      body: JSON.stringify({ turnstileToken: "XXXX.DUMMY.TOKEN.XXXX" }),
    });
    const cookie = response.headers.get("set-cookie")?.split(";")[0];
    if (!cookie) throw new ServiceError(`No session: ${response.status}`);
    // Scenarios run one after another, so the only new session is this one.
    const sessionId = (await readState()).bookings.find(
      (booking) => !before.has(booking.sessionId),
    )?.sessionId;
    if (!sessionId) throw new ServiceError("The session has no sample bookings");
    // Node accepts headers here; the DOM type does not know them.
    const options = { headers: { Cookie: cookie, Origin: BASE } } as unknown as string[];
    const socket = new WebSocket(CHAT.replace("http", "ws"), options);
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = () => reject(new ServiceError("The chat socket was refused"));
    });
    return new Visitor(cookie, socket, sessionId);
  }

  leave() {
    this.socket.close();
  }

  async say(text: string): Promise<Turn> {
    const old = await this.history();
    const message = { id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text }] };
    const id = crypto.randomUUID();
    await this.send(
      {
        type: "cf_agent_use_chat_request",
        id,
        init: {
          method: "POST",
          body: JSON.stringify({ trigger: "submit-message", messages: [...old, message] }),
        },
      },
      (frame) => frame.id === id,
    );
    return this.record(text, 0);
  }

  /** Answers the open card. Without a card the scenario goes on and its checks fail. */
  async answer(approved: boolean): Promise<Turn> {
    const label = approved ? "[approve]" : "[decline]";
    const parts = await this.lastParts();
    const open = parts.findLastIndex((part) => part.state === "approval-requested");
    if (open < 0) {
      const turn = { user: label, text: "(no open card)", tools: [] };
      this.turns.push(turn);
      return turn;
    }
    await this.send(
      {
        type: "cf_agent_tool_approval",
        toolCallId: parts[open]?.toolCallId,
        approved,
        autoContinue: true,
      },
      () => true,
    );
    return this.record(label, open);
  }

  private async history(): Promise<{ role: string; parts: Part[] }[]> {
    const response = await fetch(`${CHAT}/get-messages`, { headers: { Cookie: this.cookie } });
    if (!response.ok) throw new ServiceError(`No history: ${response.status}`);
    return response.json() as Promise<{ role: string; parts: Part[] }[]>;
  }

  private async lastParts(): Promise<Part[]> {
    const last = (await this.history()).at(-1);
    return last?.role === "assistant" ? last.parts : [];
  }

  /** Sends a frame and waits for the end of the turn it starts. */
  private send(frame: object, isOurs: (frame: { id?: string }) => boolean): Promise<void> {
    return new Promise((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timer);
        this.socket.onmessage = null;
        this.socket.onclose = null;
        if (error) reject(error);
        else resolve();
      };
      const timer = setTimeout(() => finish(new ServiceError("No answer")), TURN_TIMEOUT_MS);
      let failure: Error | undefined;
      this.socket.onclose = () => finish(new ServiceError("The chat socket closed"));
      this.socket.onmessage = ({ data }) => {
        const message = JSON.parse(String(data));
        if (message.type !== "cf_agent_use_chat_response" || !isOurs(message)) return;
        // A failed turn carries the bare code, a chunk of a running one is JSON.
        const code = message.error ? message.body : errorOf(message.body);
        if (code)
          failure =
            code === "MODEL_QUOTA_EXHAUSTED" ? new QuotaError(code) : new ServiceError(code);
        if (message.done) finish(failure);
      };
      this.socket.send(JSON.stringify(frame));
    });
  }

  /** Stores what the assistant did since the part at `from`. */
  private async record(user: string, from: number): Promise<Turn> {
    const parts = (await this.lastParts()).slice(from);
    const calls = parts.filter((part) => part.type.startsWith("tool-"));
    const open = calls.find((part) => part.state === "approval-requested");
    const turn: Turn = {
      user,
      text: parts
        .map((part) => part.text ?? "")
        .join("\n")
        .trim(),
      tools: calls.map(({ type, input = {}, state = "", output }) => ({
        name: type.slice("tool-".length),
        input,
        state,
        output,
      })),
      ...(open?.toolCallId && { card: await this.card(open.toolCallId) }),
    };
    this.turns.push(turn);
    return turn;
  }

  private async card(toolCallId: string): Promise<PendingActionView> {
    const response = await fetch(`${BASE}/api/pending-actions/${toolCallId}`, {
      headers: { Cookie: this.cookie },
    });
    if (!response.ok) throw new ServiceError(`No card: ${response.status}`);
    return ((await response.json()) as { data: PendingActionView }).data;
  }
}
