// Unit test for the citation parser:  npm test
import { CitationParser, type CitationEvent } from "../src/lib/citations.ts";
const passages = new Map([["1.1", "P11"], ["2.4", "P24"], ["3.1", "P31"]]);
function run(chunks: string[]) {
  const ev: CitationEvent[] = [];
  const p = new CitationParser(passages, (e) => ev.push(e));
  chunks.forEach((c) => p.push(c)); p.flush();
  // collapse adjacent text in same block
  const out: string[] = [];
  for (const e of ev) {
    const last = out[out.length - 1];
    if (e.t === "text" && last?.startsWith(`T${e.block}:`)) out[out.length - 1] = last + e.text;
    else out.push(e.t === "text" ? `T${e.block}:${e.text}` : `C${e.block}:${e.n}=${e.cited_text}`);
  }
  return out.join(" | ");
}
const cases: [string[], string][] = [
  [["Signed in 1940.[2.4] Then peace."], "T0:Signed in 1940. | C0:2=P24 | T1: Then peace."],
  [["Signed in 19", "40.[2", ".4][1", ".1] Then"], "T0:Signed in 1940. | C0:2=P24 | C0:1=P11 | T1: Then"],
  [["A.[2.4] [3.1] B."], "T0:A. | C0:2=P24 | C0:3=P31 | T1: B."],
  [["A [2.4, 3.1]. B"], "T0:A  | C0:2=P24 | C0:3=P31 | T1:. B"],
  [["Bad [9.9] id and [note] stays."], "T0:Bad  id and [note] stays."],
  [["Ends with [1.1]"], "T0:Ends with  | C0:1=P11"],
  [["Unfinished [2."], "T0:Unfinished [2."],
  [["A.[2.4]", " ", "B."], "T0:A. | C0:2=P24 | T1: B."],
  [["Areas.[1.,7] [2.4] Next"], "T0:Areas. | C0:2=P24 | T1: Next"],
  [["In [1918] and [3.1,] then"], "T0:In [1918] and  | C0:3=P31 | T1: then"],
];
let fail = 0;
for (const [chunks, want] of cases) { const got = run(chunks); if (got !== want) { fail++; console.log("FAIL", JSON.stringify(chunks), "\n  got ", got, "\n  want", want); } }
console.log(fail ? `${fail} failed` : `all ${cases.length} passed`);
if (fail) process.exit(1);
