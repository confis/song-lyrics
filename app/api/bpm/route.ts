import { NextResponse } from "next/server";
import { lookupBpm } from "@/lib/bpm-lookup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/bpm?title=...&artist=... — find the original song's tempo (BPM).
// Tries GetSongBPM (exact) first, then an AI estimate. Returns
// { bpm, source } where source is "getsongbpm" | "ai" | "none".
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const title = (sp.get("title") || "").trim();
  const artist = (sp.get("artist") || "").trim();

  if (!title) {
    return NextResponse.json(
      { bpm: null, source: "none", reason: "missing_title" },
      { status: 400 }
    );
  }

  const hasAnySource =
    Boolean(process.env.GETSONGBPM_API_KEY) ||
    Boolean(process.env.OPENROUTER_API_KEY) ||
    Boolean(process.env.OPENAI_API_KEY);
  if (!hasAnySource) {
    return NextResponse.json({ bpm: null, source: "none", reason: "unavailable" });
  }

  const { bpm, source } = await lookupBpm(title, artist);
  return NextResponse.json({ bpm, source });
}
