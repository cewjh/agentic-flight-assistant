// Starts the site in eval mode for the run: real model, empty database, port 5175.
import { spawn, spawnSync } from "node:child_process";

export const BASE = "http://localhost:5175";

export default async function setup() {
  const server = spawn("node scripts/dev-isolated.ts eval", { shell: true, stdio: "pipe" });
  let output = "";
  for (const stream of [server.stdout, server.stderr]) {
    stream.on("data", (chunk) => {
      output += chunk;
    });
  }
  const stop = () => {
    if (!server.pid) return;
    // On Windows, killing the shell would leave the server behind it running.
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", `${server.pid}`, "/T", "/F"]);
    else server.kill();
  };

  for (let i = 0; i < 120; i++) {
    if (server.exitCode !== null) throw new Error(`The site did not start:\n${output}`);
    const ready = await fetch(`${BASE}/__eval/state`).then(
      (response) => response.ok,
      () => false,
    );
    if (ready) return stop;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  stop();
  throw new Error(`The site did not answer in time:\n${output}`);
}
