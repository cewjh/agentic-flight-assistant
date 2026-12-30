// How often search finds the right document. Usage: pnpm kb:check [instance]; each run is 10 searches.
import { searchKnowledge } from "../server/kb/search.ts";
import { restNamespace } from "./kb-api.ts";
import { QUESTIONS } from "./kb-questions.ts";

const instance = process.argv[2] ?? "kb-dev";
let first = 0;
let top3 = 0;
for (const { question, document } of QUESTIONS) {
  const result = await searchKnowledge(restNamespace, instance, question, { timeoutMs: 30_000 });
  if (!result.ok) throw new Error(result.message);
  const found = result.data.map((passage) => passage.document);
  const rank = found.indexOf(document) + 1;
  if (rank === 1) first++;
  if (rank >= 1 && rank <= 3) top3++;
  console.log(`${rank || "-"}  ${question}  [${found.slice(0, 3).join(", ")}]`);
}
console.log(`${instance}: rank 1 ${first}/${QUESTIONS.length}, top 3 ${top3}/${QUESTIONS.length}`);
