import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { errorText, toolLabel } from "../../../app/chat/labels.ts";
import { ChatHeader } from "../../../app/chat/panel.tsx";
import { RichText } from "../../../app/chat/rich-text.tsx";
import type { ToolPart } from "../../../app/chat/types.ts";

const cancel = (state: string, rest: object = {}) =>
  toolLabel({
    type: "tool-cancel_booking",
    toolCallId: "call",
    input: { bookingCode: "ABC123" },
    state,
    ...rest,
  } as unknown as ToolPart);

describe("status line", () => {
  test("never says a booking is being cancelled before the approval", () => {
    for (const state of ["input-streaming", "input-available", "approval-requested"]) {
      expect(cancel(state)).toEqual({ text: "İşlem hazırlanıyor…", state: "running" });
    }
    expect(cancel("approval-responded").text).toBe("İptal ediliyor…");
  });

  test("tells success, refusal and a declined card apart", () => {
    expect(cancel("output-available", { output: { ok: true, data: {} } })).toEqual({
      text: "Bilet iptal edildi",
      state: "done",
    });
    expect(cancel("output-available", { output: { ok: false } }).state).toBe("failed");
    // An interrupted write may have been saved, but only if it had been approved.
    const interrupted = cancel("output-error", { approval: { id: "a", approved: true } });
    expect(interrupted.text).toContain("kontrol edin");
    expect(cancel("output-error", { approval: { id: "a" } }).text).toBe("Bilet iptal edilmedi");
    expect(cancel("output-denied")).toEqual({ text: "Bilet iptal edilmedi", state: "declined" });
  });
});

test("an unknown error gets the general text, not the raw one", () => {
  expect(errorText("connect ECONNREFUSED")).toEqual(errorText("MODEL_UNAVAILABLE"));
  expect(errorText("SESSION_LIMIT_REACHED").canRetry).toBe(false);
});

test("assistant text shows bold and lists, and never raw HTML", () => {
  const html = renderToStaticMarkup(<RichText text={"**YLK 103** rötarlı\n- <img src=x>"} />);
  expect(html).toContain("<strong>YLK 103</strong>");
  expect(html).toContain("&lt;img src=x&gt;");
  expect(html).not.toContain("- &lt;");
});

describe("chat header", () => {
  const render = (props: { canReset: boolean; busy?: boolean; resetting?: boolean }) =>
    renderToStaticMarkup(
      <ChatHeader
        canReset={props.canReset}
        busy={props.busy ?? false}
        resetting={props.resetting ?? false}
        onReset={() => {}}
        onClose={() => {}}
      />,
    );

  test("hides new conversation button when there are no messages", () => {
    const html = render({ canReset: false });
    expect(html).not.toContain("Yeni sohbet");
    expect(html).toContain("Kapat");
  });

  test("shows enabled new conversation button when idle with messages", () => {
    const html = render({ canReset: true });
    expect(html).toContain("Yeni sohbet");
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Yeni sohbet/);
  });

  test("disables new conversation button while busy or resetting", () => {
    expect(render({ canReset: true, busy: true })).toMatch(
      /<button[^>]*disabled=""[^>]*>Yeni sohbet/,
    );
    expect(render({ canReset: true, resetting: true })).toMatch(
      /<button[^>]*disabled=""[^>]*>Yeni sohbet/,
    );
  });
});
