// Live BPM (tempo) detection from the microphone.
//
// We listen for a few seconds, build a low-frequency "energy envelope" (the
// kick/bass pulse carries the beat), then autocorrelate it to find the period
// that repeats most strongly, and convert that period to beats-per-minute.
//
// It's a pragmatic estimator — good enough to lock the teleprompter to the
// groove of whatever is playing in the room, not a studio-grade analyzer.

export type BpmProgress = (secondsLeft: number) => void;

const LISTEN_SECONDS = 10;
const MIN_BPM = 50;
const MAX_BPM = 200;

function foldToRange(bpm: number): number {
  // Autocorrelation often locks onto half/double tempo. Fold into a musical
  // comfort range so 160 doesn't come back as 80 (or vice-versa).
  let b = bpm;
  while (b < 70) b *= 2;
  while (b > 170) b /= 2;
  return b;
}

export async function detectBpmFromMic(
  onProgress?: BpmProgress,
  signal?: AbortSignal
): Promise<number> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices?.getUserMedia
  ) {
    throw new Error("הדפדפן לא תומך בגישה למיקרופון");
  }

  // Disable the browser's voice processing — it would fight the music.
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });

  const AudioCtx: typeof AudioContext =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  const ctx = new AudioCtx();
  await ctx.resume().catch(() => {});

  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0;
  source.connect(analyser);

  const freq = new Uint8Array(analyser.frequencyBinCount);
  const energies: number[] = [];
  const times: number[] = [];

  const cleanup = () => {
    try {
      source.disconnect();
    } catch {}
    stream.getTracks().forEach((t) => t.stop());
    ctx.close().catch(() => {});
  };

  // Low bins (~45–260 Hz) carry the beat with fftSize 1024.
  const lowBinMax = 6;

  await new Promise<void>((resolve, reject) => {
    const start = performance.now();
    let raf = 0;
    const onAbort = () => {
      cancelAnimationFrame(raf);
      reject(new DOMException("aborted", "AbortError"));
    };
    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener("abort", onAbort, { once: true });
    }
    const tick = () => {
      const t = performance.now();
      analyser.getByteFrequencyData(freq);
      let e = 0;
      for (let i = 1; i <= lowBinMax; i++) e += freq[i];
      energies.push(e);
      times.push(t);
      const elapsed = (t - start) / 1000;
      onProgress?.(Math.max(0, Math.ceil(LISTEN_SECONDS - elapsed)));
      if (elapsed >= LISTEN_SECONDS) {
        if (signal) signal.removeEventListener("abort", onAbort);
        resolve();
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }).finally(() => {
    // Keep the mic only during listening.
    stream.getTracks().forEach((t) => t.stop());
  });

  cleanup();

  const n = energies.length;
  if (n < 60) throw new Error("לא נקלט מספיק אודיו — נסו שוב");

  // Mean sample interval (seconds) — rAF is ~uniform at the display refresh.
  const meanDt = (times[n - 1] - times[0]) / 1000 / (n - 1);
  if (!(meanDt > 0)) throw new Error("לא הצלחתי לנתח את הקצב");

  // Zero-mean the envelope so silence doesn't bias the correlation.
  const mean = energies.reduce((a, b) => a + b, 0) / n;
  const env = energies.map((v) => v - mean);

  const lagMin = Math.max(1, Math.round(60 / MAX_BPM / meanDt));
  const lagMax = Math.round(60 / MIN_BPM / meanDt);

  let bestLag = -1;
  let bestCorr = -Infinity;
  for (let lag = lagMin; lag <= lagMax && lag < n; lag++) {
    let corr = 0;
    for (let i = 0; i + lag < n; i++) corr += env[i] * env[i + lag];
    // Slight bias toward shorter lags keeps us off spurious long periods.
    corr /= Math.sqrt(lag);
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  if (bestLag <= 0 || bestCorr <= 0) {
    throw new Error("לא זוהה קצב ברור — נסו קרוב יותר לרמקול");
  }

  const periodSec = bestLag * meanDt;
  const bpm = foldToRange(60 / periodSec);
  return Math.round(bpm);
}
