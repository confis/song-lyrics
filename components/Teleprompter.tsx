"use client";

import { useEffect, useRef, useState } from "react";
import { detectBpmFromMic } from "@/lib/bpm";

type PerfSong = {
  title: string;
  artist: string | null;
  lyrics: string;
  chorus: string | null;
  bpm?: number | null;
};

// How many pixels the lyrics advance per beat, in BPM-sync mode. Calibrated so
// a typical 120 BPM song scrolls at a comfortable pace; the 🐢/🐇 buttons tune
// it to the phone, font size and song length in the room.
const DEFAULT_PX_PER_BEAT = 0.34;
const MIN_PX_PER_BEAT = 0.08;
const MAX_PX_PER_BEAT = 1.5;

// Full-screen auto-scrolling "performance" view for singing along.
export default function Teleprompter({
  song,
  onClose,
  onBpmChange,
}: {
  song: PerfSong;
  onClose: () => void;
  onBpmChange?: (bpm: number) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number>(0);
  const lastRef = useRef<number>(0);
  const accRef = useRef<number>(0); // sub-pixel accumulator

  const [playing, setPlaying] = useState(true);

  // Manual speed (pixels/second), used when not synced to BPM.
  const [speed, setSpeed] = useState<number>(() => {
    try {
      const s = Number(localStorage.getItem("perf-speed"));
      return s >= 8 && s <= 300 ? s : 40;
    } catch {
      return 40;
    }
  });

  // BPM-sync mode: scroll locked to the song's tempo.
  const [bpmMode, setBpmMode] = useState<boolean>(() => Boolean(song.bpm));
  const [bpm, setBpm] = useState<number>(() => {
    if (song.bpm && song.bpm > 0) return song.bpm;
    try {
      const s = Number(localStorage.getItem("perf-bpm"));
      return s >= 30 && s <= 300 ? s : 100;
    } catch {
      return 100;
    }
  });
  const [pxPerBeat, setPxPerBeat] = useState<number>(() => {
    try {
      const s = Number(localStorage.getItem("perf-pxperbeat"));
      return s >= MIN_PX_PER_BEAT && s <= MAX_PX_PER_BEAT
        ? s
        : DEFAULT_PX_PER_BEAT;
    } catch {
      return DEFAULT_PX_PER_BEAT;
    }
  });

  const [listening, setListening] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [fontSize, setFontSize] = useState<number>(() => {
    try {
      const s = Number(localStorage.getItem("perf-font"));
      return s >= 18 && s <= 80 ? s : 32;
    } catch {
      return 32;
    }
  });

  // The effective scroll rate (px/s) feeding the animation loop.
  const effectiveSpeed = bpmMode
    ? Math.max(4, Math.round(bpm * pxPerBeat))
    : speed;

  // Keep the loop reading the latest rate via a ref, so changing speed/bpm
  // mid-scroll doesn't restart or jump the animation.
  const speedRef = useRef(effectiveSpeed);
  useEffect(() => {
    speedRef.current = effectiveSpeed;
  }, [effectiveSpeed]);

  // Persist preferences.
  useEffect(() => {
    try {
      localStorage.setItem("perf-speed", String(speed));
    } catch {}
  }, [speed]);
  useEffect(() => {
    try {
      localStorage.setItem("perf-bpm", String(bpm));
    } catch {}
  }, [bpm]);
  useEffect(() => {
    try {
      localStorage.setItem("perf-pxperbeat", String(pxPerBeat));
    } catch {}
  }, [pxPerBeat]);
  useEffect(() => {
    try {
      localStorage.setItem("perf-font", String(fontSize));
    } catch {}
  }, [fontSize]);

  // Auto-scroll loop (pixels per second = current effective rate).
  useEffect(() => {
    lastRef.current = 0;
    function step(ts: number) {
      const el = scrollRef.current;
      if (el && playing) {
        if (!lastRef.current) lastRef.current = ts;
        const dt = (ts - lastRef.current) / 1000;
        lastRef.current = ts;
        accRef.current += speedRef.current * dt;
        const whole = Math.floor(accRef.current);
        if (whole >= 1) {
          accRef.current -= whole;
          el.scrollTop += whole;
          if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) {
            setPlaying(false);
          }
        }
      } else {
        lastRef.current = ts;
      }
      rafRef.current = requestAnimationFrame(step);
    }
    rafRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafRef.current);
  }, [playing]);

  // Keep the screen awake during a performance (where supported).
  useEffect(() => {
    let lock: { release: () => void } | null = null;
    const request = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (t: string) => Promise<{ release: () => void }> };
        };
        lock = (await nav.wakeLock?.request("screen")) ?? null;
      } catch {}
    };
    request();
    const onVis = () => {
      if (document.visibilityState === "visible") request();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      try {
        lock?.release();
      } catch {}
    };
  }, []);

  // Stop any in-flight mic capture when the view closes.
  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  function restart() {
    const el = scrollRef.current;
    if (el) el.scrollTop = 0;
    accRef.current = 0;
    setPlaying(true);
  }

  function changeBpm(next: number) {
    const clamped = Math.min(240, Math.max(40, Math.round(next)));
    setBpm(clamped);
    setBpmMode(true);
    onBpmChange?.(clamped);
  }

  async function listen() {
    if (listening) {
      abortRef.current?.abort();
      return;
    }
    setMicError(null);
    setListening(true);
    setPlaying(false); // pause scrolling so motion doesn't distract
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const detected = await detectBpmFromMic((s) => setSecondsLeft(s), ac.signal);
      changeBpm(detected);
      setPlaying(true);
    } catch (err) {
      if ((err as DOMException)?.name === "AbortError") {
        // user cancelled — no message
      } else if ((err as DOMException)?.name === "NotAllowedError") {
        setMicError("אין הרשאה למיקרופון. אפשרו גישה בהגדרות הדפדפן.");
      } else {
        setMicError(
          err instanceof Error ? err.message : "לא הצלחתי לזהות את הקצב"
        );
      }
    } finally {
      setListening(false);
      setSecondsLeft(0);
      abortRef.current = null;
    }
  }

  return (
    <div className="tp-overlay">
      <div
        className="tp-scroll"
        ref={scrollRef}
        onClick={() => setPlaying((p) => !p)}
      >
        <div className="tp-inner" style={{ fontSize: `${fontSize}px` }}>
          <div className="tp-title">
            {song.title}
            {song.artist ? ` — ${song.artist}` : ""}
          </div>
          {song.chorus && <div className="tp-chorus">{song.chorus}</div>}
          <div className="tp-lyrics">{song.lyrics}</div>
          <div className="tp-end">● ● ●</div>
        </div>
      </div>

      <div className="tp-controls" onClick={(e) => e.stopPropagation()}>
        <div className="tp-moderow">
          <button
            className={`tp-mode${!bpmMode ? " on" : ""}`}
            onClick={() => setBpmMode(false)}
          >
            ↔ מהירות
          </button>
          <button
            className={`tp-mode${bpmMode ? " on" : ""}`}
            onClick={() => setBpmMode(true)}
          >
            🎵 קצב (BPM)
          </button>
        </div>

        {bpmMode ? (
          <>
            <div className="tp-speedrow">
              <span className="tp-speedlabel">קצב השיר</span>
              <input
                className="tp-slider"
                type="range"
                min={40}
                max={200}
                step={1}
                value={bpm}
                onChange={(e) => changeBpm(Number(e.target.value))}
                aria-label="קצב השיר ב-BPM"
              />
              <span className="tp-val">{bpm}</span>
            </div>
            <div className="tp-bpmnote">
              {listening
                ? `מאזין… ${secondsLeft} שׁנ׳`
                : micError
                ? micError
                : `BPM · גלילה ≈ ${effectiveSpeed}px/שׁנ׳`}
            </div>
          </>
        ) : (
          <div className="tp-speedrow">
            <span className="tp-speedlabel">🐢 מהירות גלילה 🐇</span>
            <input
              className="tp-slider"
              type="range"
              min={8}
              max={300}
              step={2}
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
              aria-label="מהירות גלילה"
            />
            <span className="tp-val">{speed}</span>
          </div>
        )}

        <div className="tp-buttons">
          <button className="tp-btn" onClick={onClose} title="סגור">
            ✕
          </button>
          <button className="tp-btn" onClick={restart} title="התחל מחדש">
            ⟲
          </button>
          {bpmMode ? (
            <>
              <button
                className="tp-btn"
                onClick={() =>
                  setPxPerBeat((v) =>
                    Math.max(MIN_PX_PER_BEAT, +(v - 0.03).toFixed(3))
                  )
                }
                title="פחות גלילה לכל פעימה"
              >
                🐢
              </button>
              <button
                className="tp-btn tp-play"
                onClick={() => setPlaying((p) => !p)}
                title={playing ? "עצור" : "נגן"}
              >
                {playing ? "⏸ עצור" : "▶ נגן"}
              </button>
              <button
                className="tp-btn"
                onClick={() =>
                  setPxPerBeat((v) =>
                    Math.min(MAX_PX_PER_BEAT, +(v + 0.03).toFixed(3))
                  )
                }
                title="יותר גלילה לכל פעימה"
              >
                🐇
              </button>
              <button
                className={`tp-btn tp-listen${listening ? " live" : ""}`}
                onClick={listen}
                title="זהה קצב מהמיקרופון"
              >
                {listening ? `⏹ ${secondsLeft}` : "🎤 האזן"}
              </button>
            </>
          ) : (
            <>
              <button
                className="tp-btn"
                onClick={() => setSpeed((s) => Math.max(8, s - 6))}
                title="איטי יותר"
              >
                🐢
              </button>
              <button
                className="tp-btn tp-play"
                onClick={() => setPlaying((p) => !p)}
                title={playing ? "עצור" : "נגן"}
              >
                {playing ? "⏸ עצור" : "▶ נגן"}
              </button>
              <button
                className="tp-btn"
                onClick={() => setSpeed((s) => Math.min(300, s + 6))}
                title="מהיר יותר"
              >
                🐇
              </button>
            </>
          )}
          <button
            className="tp-btn"
            onClick={() => setFontSize((f) => Math.max(18, f - 2))}
            title="טקסט קטן יותר"
          >
            א−
          </button>
          <button
            className="tp-btn"
            onClick={() => setFontSize((f) => Math.min(80, f + 2))}
            title="טקסט גדול יותר"
          >
            א+
          </button>
        </div>
      </div>
    </div>
  );
}
