import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { describeError } from "@/lib/rag";

export const runtime = "nodejs";
// Read at request time: the database is not reachable while Vercel builds.
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [version, arts, vecs, topics] = await Promise.all([
      query<{ v: string }>("SELECT VERSION() AS v"),
      query<{ lang: string; n: number }>("SELECT lang, COUNT(*) AS n FROM article GROUP BY lang"),
      query<{ n: number }>("SELECT COUNT(*) AS n FROM article_vector"),
      query<{ n: number }>(
        "SELECT COUNT(*) AS n FROM (SELECT wikidata_id FROM article WHERE wikidata_id IS NOT NULL GROUP BY wikidata_id HAVING COUNT(DISTINCT lang) = 3) t",
      ),
    ]);
    return NextResponse.json(
      {
      mariadb: version.rows[0].v,
      articles: Object.fromEntries(arts.rows.map((r) => [r.lang, r.n])),
      vectors: vecs.rows[0].n,
      topicsInAllThree: topics.rows[0].n,
      },
      { headers: { "cache-control": "public, s-maxage=3600, stale-while-revalidate=86400" } },
    );
  } catch (err) {
    return NextResponse.json({ error: describeError(err) }, { status: 500 });
  }
}
