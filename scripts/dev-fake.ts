// The site with the scripted model, test secrets and an empty database of its own. Usage: pnpm dev:fake
import { spawnSync } from "node:child_process";
import { copyFileSync, rmSync } from "node:fs";

const STATE = ".wrangler/fake";
const DATABASE = "00000000-0000-4000-8000-000000000000";

copyFileSync(".dev.vars.fake.example", ".dev.vars.fake");
rmSync(STATE, { recursive: true, force: true });
for (const command of [
  `pnpm cf d1 migrations apply ${DATABASE} --local --persist-to ${STATE}`,
  "pnpm react-router dev --mode fake --port 5174 --strictPort",
]) {
  const { status } = spawnSync(command, { stdio: "inherit", shell: true });
  if (status !== 0) process.exit(status ?? 1);
}
