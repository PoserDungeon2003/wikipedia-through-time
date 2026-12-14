import { NextRequest, NextResponse } from "next/server";
import { categoryCoverage, neighbourhoodGaps } from "@/lib/gaps";
import { describeError } from "@/lib/rag";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const q = (p.get("q") ?? "").trim();
  const category = p.get("category") || null;
  const target = p.get("target") === "sv" ? "sv" : "en";
  try {
    const [neighbourhood, coverage] = await Promise.all([
      q ? neighbourhoodGaps(q) : Promise.resolve(null),
      categoryCoverage(category, target),
    ]);
    return NextResponse.json({ neighbourhood, category: { name: category, target, ...coverage } });
  } catch (err) {
    return NextResponse.json({ error: describeError(err) }, { status: 500 });
  }
}
