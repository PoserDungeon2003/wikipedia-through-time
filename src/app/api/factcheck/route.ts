import { NextRequest } from "next/server";
import { articles, search } from "@/lib/search";
import { ndjson, streamAnswer, toSearchResults } from "@/lib/rag";
import { FACTCHECK_SYSTEM } from "@/lib/prompts";

export const runtime = "nodejs";
export const maxDuration = 120;

/** Check a claim against the articles MariaDB finds for it. */
export async function POST(req: NextRequest) {
  const body = (await req.json()) as { claim?: string };
  const claim = (body.claim ?? "").trim();
  return ndjson(async (send) => {
    if (!claim) throw new Error("Enter a claim to check.");
    const r = await search(claim, { mode: "hybrid", limit: 6 });
    send({ t: "meta", stage: "retrieval", sql: r.sql, timings: r.timings, embedProvider: r.embedProvider });
    const arts = await articles(r.hits);
    const { blocks, sources } = toSearchResults(arts, 12_000);
    send({ t: "sources", sources });
    await streamAnswer({ system: FACTCHECK_SYSTEM, results: blocks, prompt: `Claim to check: ${claim}`, send });
  });
}
