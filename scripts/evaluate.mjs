// Retrieval quality on the 37 test questions from the MariaDB starter repo (data/test-questions.tsv).
// A hit = the expected article in any language (same Wikidata topic) within the top k.
//   node scripts/evaluate.mjs [base-url]      (default http://localhost:3000)
import { readFileSync } from "node:fs";

const base = process.argv.slice(2).find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const rows = readFileSync(new URL("../data/test-questions.tsv", import.meta.url), "utf8")
  .trim().split("\n").slice(1).map((l) => l.split("\t"));

const kwArg = process.argv.find((a) => a.startsWith("--kw="));
const kw = kwArg ? `&kw=${kwArg.slice(5)}` : "";
for (const mode of (process.argv.includes("--hybrid-only") ? ["hybrid"] : ["vector", "keyword", "hybrid"])) {
  let h1 = 0, h5 = 0, h10 = 0, mrr = 0, ms = 0;
  const misses = [];
  for (const [lang, question, expected] of rows) {
    const t = performance.now();
    const d = await (await fetch(`${base}/api/search?mode=${mode}&limit=10${kw}&q=${encodeURIComponent(question)}`)).json();
    ms += performance.now() - t;
    if (d.error) throw new Error(d.error);
    const rank = d.hits.findIndex((h) =>
      (h.lang === "fi" && h.title === expected) ||
      (h.wikidata_id && (d.versions[h.wikidata_id] ?? []).some((v) => v.lang === "fi" && v.title === expected)));
    if (rank === 0) h1++;
    if (rank >= 0 && rank < 5) h5++;
    if (rank >= 0) { h10++; mrr += 1 / (rank + 1); } else misses.push(`${lang}: ${question}`);
  }
  const n = rows.length, pct = (x) => `${Math.round((100 * x) / n)}%`;
  console.log(`${mode.padEnd(8)} hit@1 ${pct(h1)}  hit@5 ${pct(h5)}  hit@10 ${pct(h10)}  MRR ${(mrr / n).toFixed(2)}  avg ${Math.round(ms / n)} ms`);
  if (process.argv.includes("--misses")) misses.forEach((m) => console.log("   miss", m));
}
