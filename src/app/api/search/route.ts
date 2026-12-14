import { NextRequest, NextResponse } from "next/server";
import { languageVersions, search, type Lang, type Mode } from "@/lib/search";
import { describeError } from "@/lib/rag";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const q = (p.get("q") ?? "").trim();
  if (!q) return NextResponse.json({ error: "Missing q" }, { status: 400 });
  try {
    const result = await search(q, {
      mode: (p.get("mode") as Mode) ?? "vector",
      lang: (p.get("lang") as Lang) || null,
      category: p.get("category") || null,
      limit: Number(p.get("limit") ?? 10),
      keywordWeight: p.has("kw") ? Number(p.get("kw")) : undefined,
    });
    const versions = await languageVersions(result.hits.map((h) => h.wikidata_id ?? ""));
    return NextResponse.json({ ...result, versions });
  } catch (err) {
    return NextResponse.json({ error: describeError(err) }, { status: 500 });
  }
}
