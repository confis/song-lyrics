import { NextResponse } from "next/server";
import { lookupSongBpm } from "@/lib/bpm-lookup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/bpm?title=...&artist=... — look up the original song's tempo (BPM).
// Returns { bpm: number } on success, or { bpm: null, reason } otherwise.
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const title = (sp.get("title") || "").trim();
  const artist = (sp.get("artist") || "").trim();

  if (!title) {
    return NextResponse.json(
      { bpm: null, reason: "missing_title" },
      { status: 400 }
    );
  }

  if (!process.env.GETSONGBPM_API_KEY) {
    return NextResponse.json({ bpm: null, reason: "no_api_key" });
  }

  const bpm = await lookupSongBpm(title, artist);
  return NextResponse.json({ bpm, reason: bpm ? "ok" : "not_found" });
}
