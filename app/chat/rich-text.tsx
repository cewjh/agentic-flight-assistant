// biome-ignore-all lint/suspicious/noArrayIndexKey: lines have no other identity; text only grows at the end
import { Fragment } from "react";

const bold = (line: string) =>
  line
    .split(/\*\*(.+?)\*\*/g)
    .map((piece, i) =>
      i % 2 === 1 ? <strong key={i}>{piece}</strong> : <Fragment key={i}>{piece}</Fragment>,
    );

/** The little Markdown the assistant writes: lines, list items and bold. Never raw HTML. */
export function RichText({ text }: { text: string }) {
  const lines = text.split("\n").filter((line) => line.trim());
  return (
    <div className="space-y-2">
      {lines.map((line, i) => {
        const item = /^\s*[-*] (.*)$/.exec(line)?.[1];
        return item === undefined ? (
          <p key={i}>{bold(line)}</p>
        ) : (
          <p key={i} className="relative pl-4 before:absolute before:left-0 before:content-['–']">
            {bold(item)}
          </p>
        );
      })}
    </div>
  );
}
