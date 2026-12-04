// Look up a song's original tempo (BPM) from GetSongBPM (https://getsongbpm.com)
// by title + artist. Requires GETSONGBPM_API_KEY. Returns a rounded BPM or null.
//
// Usage of this data requires a visible backlink to GetSongBPM.com — see the
// credit rendered in the app footer (app/layout.tsx).
//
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
      const tempo = Math.round(Number(item?.tempo));
      if (Number.isFinite(tempo) && tempo > 0) {
        return Math.min(300, Math.max(30, tempo));
      }
    }
    return null;
  } catch {
    return null;
  }
}
