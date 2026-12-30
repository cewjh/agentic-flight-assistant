import { expect, test } from "vitest";
import {
  addedLines,
  findLeaks,
  isSecretFile,
  parseSecretValues,
} from "../../scripts/check-staged-secrets.ts";

const file = (line: string) => new Map([["src/a.ts", [line]]]);
const x = (length: number) => "x".repeat(length);

test.each([
  ["Google API key", `AIza${x(35)}`],
  ["Google auth key", `AQ.${x(40)}`],
  ["Langfuse secret key", `sk-lf-${"0".repeat(36)}`],
  ["Cloudflare user token", `cfut_${x(40)}`],
  ["Cloudflare account token", `cfat_${x(40)}`],
  ["private key", `-----BEGIN ${"RSA"} PRIVATE KEY-----`],
])("catches a %s", (_name, value) => {
  expect(findLeaks(file(`const k = "${value}";`), [])).toEqual(["src/a.ts"]);
});

test("catches a value from the local secret files, whatever its format", () => {
  const secrets = parseSecretValues("# note=1\nADMIN_PASSWORD=ab12-cd34-ef56\nEMPTY=\n");
  expect(secrets).toEqual(["ab12-cd34-ef56"]);
  expect(findLeaks(file("password: ab12-cd34-ef56"), secrets)).toEqual(["src/a.ts"]);
  expect(findLeaks(file("nothing here"), secrets)).toEqual([]);
});

test.each([
  ["A=value-123 # note", "value-123"],
  ['A="value-123" # note', "value-123"],
  ["A='value#123'", "value#123"],
  ["A=value#123", "value#123"],
])("reads the value of %s", (line, value) => {
  expect(parseSecretValues(line)).toEqual([value]);
});

test("ignores public values that live in the secret files", () => {
  expect(parseSecretValues("URL=https://example.com\nTURNSTILE_SECRET_KEY=1x0000000AA")).toEqual(
    [],
  );
});

test("looks only at added lines, so a leaked key can be removed", () => {
  const diff = [
    "diff --git a/src/a.ts b/src/a.ts",
    "--- a/src/a.ts",
    "+++ b/src/a.ts",
    "@@ -1 +1 @@",
    `-const k = "AIza${x(35)}";`,
    "+const k = readKey();",
  ].join("\n");
  expect(addedLines(diff)).toEqual(new Map([["src/a.ts", ["const k = readKey();"]]]));
  expect(findLeaks(addedLines(diff), [])).toEqual([]);
});

test("recognises secret file names but allows examples", () => {
  expect([".env", ".dev.vars", "app/.env.local", ".env-ş"].every(isSecretFile)).toBe(true);
  expect(["env.ts", ".env.example", "docs/env.md"].some(isSecretFile)).toBe(false);
});
