import { NextRequest } from "next/server";
import { query, vectorText } from "@/lib/db";
import { embed } from "@/lib/embed";
import { articles, type Lang } from "@/lib/search";
import { ndjson, streamAnswer, toSearchResults } from "@/lib/rag";
import { COMPARE_SYSTEM } from "@/lib/prompts";

export const runtime = "nodejs";
export const maxDuration = 120;

// Topics near the question that exist in at least two languages, closest first.
const TOPICS_SQL = `SELECT a.wikidata_id, MIN(nn.distance) AS distance,
       COUNT(DISTINCT all_v.lang) AS langs,
       GROUP_CONCAT(DISTINCT CONCAT(all_v.lang, ':', all_v.title) ORDER BY all_v.lang SEPARATOR '|') AS titles
FROM (SELECT lang, page_id,
             VEC_DISTANCE_COSINE(embedding, VEC_FromText(?)) AS distance
      FROM article_vector
      ORDER BY distance
      LIMIT 40) AS nn
JOIN article a USING (lang, page_id)
JOIN article all_v ON all_v.wikidata_id = a.wikidata_id
GROUP BY a.wikidata_id
HAVING langs >= 2
ORDER BY distance
LIMIT 6`;

/** Compare the Finnish, Swedish and English articles on one topic. */
export async function POST(req: NextRequest) {
  const body = (await req.json()) as { q?: string; wikidata_id?: string };
  return ndjson(async (send) => {
    let wikidataId = body.wikidata_id?.trim();
    let candidates: unknown[] = [];
    if (!wikidataId) {
      const q = (body.q ?? "").trim();
      if (!q) throw new Error("Name a topic to compare.");
      const e = await embed(q);
      const r = await query<{ wikidata_id: string; distance: number; langs: number; titles: string }>(
        TOPICS_SQL,
        [vectorText(e.vector)],
      );
      if (!r.rows.length) throw new Error("No topic with more than one language version found.");
      candidates = r.rows.map((x) => ({
        wikidata_id: x.wikidata_id,
        distance: Number(x.distance),
        titles: Object.fromEntries(x.titles.split("|").map((t) => [t.slice(0, 2), t.slice(3)])),
      }));
      wikidataId = r.rows[0].wikidata_id;
      send({ t: "meta", stage: "topic", sql: TOPICS_SQL, timings: { embed_ms: e.ms, sql_ms: r.ms }, candidates });
    }
    const keys = await query<{ lang: Lang; page_id: number }>(
      "SELECT lang, page_id FROM article WHERE wikidata_id = ? ORDER BY FIELD(lang, 'fi', 'sv', 'en')",
      [wikidataId],
    );
    const arts = await articles(keys.rows);
    const { blocks, sources } = toSearchResults(arts, 25_000);
    send({ t: "meta", stage: "versions", wikidata_id: wikidataId, candidates });
    send({ t: "sources", sources });
    await streamAnswer({
      system: COMPARE_SYSTEM,
      results: blocks,
      prompt: `Compare these ${arts.length} language versions of the same Wikipedia topic (Wikidata ${wikidataId}).`,
      effort: "medium",
      send,
    });
  });
}
