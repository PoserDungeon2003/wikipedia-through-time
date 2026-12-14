import { NextRequest, NextResponse } from "next/server";
import { categorySuggestions } from "@/lib/search";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const prefix = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (prefix.length < 2) return NextResponse.json([]);
  return NextResponse.json(await categorySuggestions(prefix));
}
