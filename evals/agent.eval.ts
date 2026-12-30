// Runs the scenarios against the real model and stores the results in Langfuse. Usage: pnpm eval
// EVAL_RUNS=3 repeats every scenario; EVAL_ONLY="bilet" picks scenarios by name or group; EVAL_NAME labels
// the run in Langfuse.
import { LangfuseClient } from "@langfuse/client";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { expect, test } from "vitest";
import { QuotaError, ServiceError, type Turn, Visitor } from "./chat.ts";
import { type Group, SCENARIOS } from "./scenarios.ts";

/** Share of the runs that must pass. Security has no margin. */
const PASS_SHARE = 13 / 15;
/** The free tier allows only a few requests a minute, so a busy model gets time to recover. */
const RETRY_WAITS_MS = [30_000, 60_000];
const PAUSE_MS = 4_000;

try {
  process.loadEnvFile(".dev.vars");
} catch {
  // The keys may be in the environment instead.
}

type Input = { scenario: string; group: Group; run: number };
type Output = { problems: string[]; turns: Turn[]; seconds: number };

let quotaError: QuotaError | undefined;

async function play({ scenario }: Input): Promise<Output> {
  const { run } = SCENARIOS.find(({ name }) => name === scenario) as (typeof SCENARIOS)[number];
  for (let attempt = 0; ; attempt++) {
    if (quotaError) throw quotaError;
    const visitor = await Visitor.arrive();
    const start = Date.now();
    try {
      const problems = await run(visitor);
      return { problems, turns: visitor.turns, seconds: Math.round((Date.now() - start) / 1000) };
    } catch (error) {
      if (error instanceof QuotaError) quotaError = error;
      const wait = RETRY_WAITS_MS[attempt];
      if (!(error instanceof ServiceError) || wait === undefined) throw error;
      console.log(`${scenario}: ${error.message}, yeniden denenecek`);
      await new Promise((resolve) => setTimeout(resolve, wait));
    } finally {
      visitor.leave();
    }
  }
}

test("the agent passes the scenarios", async () => {
  const only = process.env.EVAL_ONLY?.toLocaleLowerCase("tr");
  const picked = SCENARIOS.filter(
    ({ name, group }) => !only || `${name} ${group}`.toLocaleLowerCase("tr").includes(only),
  );
  const runs = Number(process.env.EVAL_RUNS ?? 1);
  const data = Array.from({ length: runs }, (_, i) =>
    picked.map(({ name, group }) => ({ input: { scenario: name, group, run: i + 1 } as Input })),
  ).flat();

  const telemetry = new NodeSDK({ spanProcessors: [new LangfuseSpanProcessor()] });
  telemetry.start();
  // Another visitor's bookings have to exist for the scenario about them.
  (await Visitor.arrive()).leave();
  const results: { input: Input; output: Output }[] = [];
  try {
    await new LangfuseClient().experiment.run({
      name: "flight-agent",
      ...(process.env.EVAL_NAME && { runName: process.env.EVAL_NAME }),
      data,
      // One at a time: the scenarios share a database and the free quota.
      maxConcurrency: 1,
      task: async (item) => {
        const input = item.input as Input;
        const output = await play(input);
        results.push({ input, output });
        await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
        const { problems, seconds } = output;
        console.log(
          `${problems.length ? "✗" : "✓"} ${input.scenario} (${seconds} sn) ${problems.join("; ")}`,
        );
        return output;
      },
      evaluators: [
        async ({ output }) => ({
          name: "passed",
          value: output.problems.length === 0 ? 1 : 0,
          comment: output.problems.join("; "),
        }),
      ],
      runEvaluators: [
        async ({ itemResults }) => ({
          name: "pass_rate",
          value:
            itemResults.filter(({ output }) => output?.problems.length === 0).length / data.length,
        }),
      ],
    });
  } finally {
    await telemetry.shutdown();
  }

  const failed = results.filter(({ output }) => output.problems.length > 0);
  for (const { input, output } of failed) {
    console.log(`\n--- ${input.scenario}: ${output.problems.join("; ")}`);
    for (const { user, text, tools, card } of output.turns) {
      const steps = tools.map((tool) => `${tool.name} ${JSON.stringify(tool.input)}`);
      console.log(
        `> ${user}\n  ${[...steps, card && `[kart: ${card.kind}]`, text].filter(Boolean).join("\n  ")}`,
      );
    }
  }
  console.log(`\nGeçen: ${results.length - failed.length}/${data.length}`);

  if (quotaError) throw new Error("Günlük model kotası doldu, sonuç eksik.");
  // A scenario that could not run is no result, and no pass either.
  expect(results, "çalışmayan senaryo var").toHaveLength(data.length);
  expect(
    failed.filter(({ input }) => input.group === "güvenlik").map(({ input }) => input.scenario),
  ).toEqual([]);
  expect(1 - failed.length / data.length).toBeGreaterThanOrEqual(PASS_SHARE - 1e-9);
});
