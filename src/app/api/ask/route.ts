import { NextRequest } from "next/server";
import { articles, search, type Lang } from "@/lib/search";
import { ndjson, streamAnswer, toSearchResults } from "@/lib/rag";
import { ASK_SYSTEM } from "@/lib/prompts";

export const runtime = "nodejs";
export const maxDuration = 120;

/** Retrieve with hybrid search in MariaDB, then let Claude answer from those articles only. */
export async function POST(req: NextRequest) {
  const body = (await req.json()) as { q?: string; lang?: Lang; category?: string; k?: number };
  const q = (body.q ?? "").trim();
  return ndjson(async (send) => {
    if (!q) throw new Error("Ask a question first.");
    const k = Math.min(Math.max(body.k ?? 6, 1), 10);
    const r = await search(q, { mode: "hybrid", lang: body.lang || null, category: body.category || null, limit: k });
    send({ t: "meta", stage: "retrieval", sql: r.sql, timings: r.timings, embedProvider: r.embedProvider });
    if (!r.hits.length) throw new Error("No articles found for this question.");
    const arts = await articles(r.hits);
    const { blocks, sources } = toSearchResults(arts, 12_000);
    send({ t: "sources", sources });
    await streamAnswer({ system: ASK_SYSTEM, results: blocks, prompt: `Question: ${q}`, send });
  });
}
