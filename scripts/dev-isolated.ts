// The site with an empty database of its own. `pnpm dev:fake` uses the scripted model and test
// secrets; `pnpm eval` starts it with "eval", which keeps the real model and .dev.vars.
import { spawnSync } from "node:child_process";
import { copyFileSync, rmSync } from "node:fs";

const mode = process.argv[2] === "eval" ? "eval" : "fake";
const port = mode === "eval" ? 5175 : 5174;
const STATE = `.wrangler/${mode}`;
const DATABASE = "d12d3a8f-098d-47ef-8f32-b69c084ffb72";

// `CI` keeps the site from connecting to a Cloudflare account, so anyone can run the scripted one.
const env = mode === "fake" ? { ...process.env, CI: "true" } : process.env;

if (mode === "fake") copyFileSync(".dev.vars.fake.example", ".dev.vars.fake");
rmSync(STATE, { recursive: true, force: true });
for (const command of [
  `pnpm cf d1 migrations apply ${DATABASE} --local --persist-to ${STATE}`,
  `pnpm react-router dev --mode ${mode} --port ${port} --strictPort`,
]) {
  const { status } = spawnSync(command, { stdio: "inherit", shell: true, env });
  if (status !== 0) process.exit(status ?? 1);
}
