/** A message from the page that the chat should send. Each one is a new object. */
export type PageRequest = { text: string };

const OPEN_CHAT = "flight-assistant:open-chat";

/** Opens the chat from anywhere on the site. With a message, it is sent right away. */
export function openChat(message?: string) {
  window.dispatchEvent(new CustomEvent(OPEN_CHAT, { detail: message }));
}

export function onOpenChat(listener: (message?: string) => void) {
  const handle = (event: Event) => listener((event as CustomEvent<string | undefined>).detail);
  window.addEventListener(OPEN_CHAT, handle);
  return () => window.removeEventListener(OPEN_CHAT, handle);
}
