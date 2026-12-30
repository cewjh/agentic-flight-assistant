import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const SECRET_FILES = [".dev.vars", ".prod.vars", ".env"];
const SECRET_FILE_NAME = /(^|\/)\.(dev\.vars|prod\.vars|env)(?!.*\.example$)/;

const KEY_FORMATS = [
  /AIza[0-9A-Za-z_-]{30}/, // Google API key
  /\bAQ\.[0-9A-Za-z_-]{20}/, // Google auth key
  /sk-lf-[0-9a-f-]{20}/, // Langfuse secret key
  /cf(ut|at|k)_[0-9A-Za-z]{30}/, // Cloudflare tokens
  /-----BEGIN [A-Z ]*PRIVATE KEY/,
];

/** Values that are public or harmless even though they sit in a secret file. */
const PUBLIC_VALUE = /^(https?:\/\/|1x0000)/;

export function parseSecretValues(fileContent: string): string[] {
  return fileContent
    .split(/\r?\n/)
    .filter((line) => line.includes("=") && !line.trimStart().startsWith("#"))
    .map((line) =>
      line
        .slice(line.indexOf("=") + 1)
        .trim()
        .replace(/^(?:(["'])(.*?)\1|(.*?))(?:\s+#.*)?$/, "$2$3"),
    )
    .filter((value) => value.length >= 8 && !PUBLIC_VALUE.test(value));
}

/** Reads a zero-context diff and returns the added lines of each file. */
export function addedLines(diff: string): Map<string, string[]> {
  const files = new Map<string, string[]>();
  let current: string[] = [];
  let inHeader = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) inHeader = true;
    else if (line.startsWith("@@")) inHeader = false;
    else if (inHeader && line.startsWith("+++ ")) {
      current = [];
      files.set(line.slice(4).replace(/^b\//, "").trim(), current);
    } else if (!inHeader && line.startsWith("+")) current.push(line.slice(1));
  }
  return files;
}

/** Returns file names only, so a match is never printed. */
export function findLeaks(files: Map<string, string[]>, secrets: string[]): string[] {
  return [...files]
    .filter(([, lines]) =>
      lines.some(
        (line) =>
          KEY_FORMATS.some((format) => format.test(line)) ||
          secrets.some((secret) => line.includes(secret)),
      ),
    )
    .map(([name]) => name);
}

export const isSecretFile = (name: string) => SECRET_FILE_NAME.test(name);

function git(...args: string[]): string {
  return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
}

if (import.meta.main) {
  const names = git("diff", "--cached", "--name-only", "-z", "--diff-filter=ACMR").split("\0");
  const secrets = SECRET_FILES.filter((file) => existsSync(file)).flatMap((file) =>
    parseSecretValues(readFileSync(file, "utf8")),
  );
  const diff = git("diff", "--cached", "-U0", "--no-color", "--no-ext-diff", "--diff-filter=ACMR");
  const blocked = [
    ...new Set([...names.filter(isSecretFile), ...findLeaks(addedLines(diff), secrets)]),
  ];
  if (blocked.length > 0) {
    console.error(`Refusing to commit. Possible secret in:\n${blocked.join("\n")}`);
    process.exit(1);
  }
}
