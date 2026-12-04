import OpenAI from "openai";
import { getLLMConfig, discoverFreeModels } from "@/lib/extract";

// Find a song's original tempo (BPM) by title + artist, from two sources:
//   1. GetSongBPM (https://getsongbpm.com) — exact data for known songs, needs
//      GETSONGBPM_API_KEY and a backlink (rendered in the footer).
//   2. The connected LLM (OpenRouter/OpenAI) — a best-effort estimate when the
//      exact source is unavailable or has no match.
//
// GetSongBPM is preferred; the AI estimate is the fallback.

export type BpmResult = {
  bpm: number | null;
  source: "getsongbpm" | "ai" | "none";
};

function clampBpm(n: number): number | null {
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(300, Math.max(30, Math.round(n)));
}

// ---- Source 1: GetSongBPM --------------------------------------------------
// API: https://api.getsong.co/search/?api_key=KEY&type=both&lookup=song:X artist:Y
// The matching song object carries `tempo` (a string, e.g. "120").

export async function lookupSongBpm(
  title: string,
  artist: string
): Promise<number | null> {
  const key = process.env.GETSONGBPM_API_KEY;
  const t = (title || "").trim();
  if (!key || !t) return null;

  const a = (artist || "").trim();
  const type = a ? "both" : "song";
  const lookup = a ? `song:${t} artist:${a}` : `song:${t}`;
  const url =
    `https://api.getsong.co/search/?api_key=${encodeURIComponent(key)}` +
    `&type=${type}&limit=5&lookup=${encodeURIComponent(lookup)}`;

  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Setlist/1.0 (+https://getsongbpm.com)" },
      // The tempo of a song never changes — let the platform cache it.
      cache: "force-cache",
    });
    if (!res.ok) return null;

    const data: unknown = await res.json();
    const search = (data as { search?: unknown })?.search;
    let list: Array<{ tempo?: unknown }> = [];
    if (Array.isArray(search)) list = search as Array<{ tempo?: unknown }>;
    else if (search && typeof search === "object")
      list = [search as { tempo?: unknown }];

    for (const item of list) {
      const tempo = clampBpm(Number(item?.tempo));
      if (tempo) return tempo;
    }
    return null;
  } catch {
    return null;
  }
}

// ---- Source 2: AI estimate -------------------------------------------------
export async function estimateBpmWithAI(
  title: string,
  artist: string
): Promise<number | null> {
  const t = (title || "").trim();
  if (!t) return null;
  const cfg = getLLMConfig();
  if (!cfg) return null;

  let models = cfg.models;
  if (cfg.isOpenRouter && !cfg.hasOverride) {
    const discovered = await discoverFreeModels(cfg.apiKey);
    if (discovered.length) {
      models = Array.from(new Set([...discovered, ...cfg.models]));
    }
  }

  const client = new OpenAI({
    apiKey: cfg.apiKey,
    baseURL: cfg.baseURL,
    defaultHeaders: cfg.isOpenRouter
      ? {
          "HTTP-Referer": "https://song-lyrics-eight.vercel.app",
          "X-Title": "Setlist",
        }
      : undefined,
  });

  const system =
    "You are a music expert. Given a song, reply with ONLY the tempo of the " +
    "original studio recording in beats per minute, as a single integer " +
    "(for example: 120). No words, no units, no range. If you are not " +
    "reasonably sure, reply with 0.";
  const user = `Song: "${t}"${artist?.trim() ? ` by ${artist.trim()}` : ""}`;

  for (const model of models) {
    try {
      const c = await client.chat.completions.create({
        model,
        temperature: 0,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      });
      const txt = c.choices[0]?.message?.content || "";
      const m = txt.match(/\d{1,3}/);
      if (m) {
        const n = Number(m[0]);
        if (n === 0) return null; // model signalled "unknown"
        const bpm = clampBpm(n);
        if (bpm) return bpm;
      }
    } catch {
      /* try the next model */
    }
  }
  return null;
}

// ---- Orchestrator ----------------------------------------------------------
// Exact source first, AI estimate as fallback.
export async function lookupBpm(
  title: string,
  artist: string
): Promise<BpmResult> {
  const exact = await lookupSongBpm(title, artist);
  if (exact) return { bpm: exact, source: "getsongbpm" };

  const ai = await estimateBpmWithAI(title, artist);
  if (ai) return { bpm: ai, source: "ai" };

  return { bpm: null, source: "none" };
}
