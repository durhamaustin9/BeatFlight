import type { MusicalPulse } from "./rhythm.ts";

export interface LiveAudioFrame {
  readonly timeSeconds: number;
  readonly energy: number;
  readonly bass: number;
  readonly snare: number;
  readonly vocals: number;
  readonly brightness: number;
  readonly intensity: number;
  readonly bpm: number;
  readonly beatAnchorSeconds: number;
  readonly pulses: readonly MusicalPulse[];
  readonly playbackState: "listening" | "paused" | "resyncing";
  readonly generation: number;
}

const MIN_BPM = 70;
const MAX_BPM = 180;
const MIN_ONSET_GAP_SECONDS = 0.22;
const MAX_PULSES = 192;
const PAUSE_AFTER_SECONDS = 2.75;
const RESYNC_AFTER_ONSET_GAP_SECONDS = 1.35;
const RESYNC_WINDOW_SECONDS = 0.9;
const SIGNAL_THRESHOLD = 0.006;

/**
 * Display capture audio is optional even when getDisplayMedia exists. Limit
 * the computer-audio affordance to desktop Chromium-family browsers, where
 * tab/system audio capture is plausibly available, and still verify the
 * returned stream at runtime.
 */
export function shouldOfferComputerAudioCapture(
  userAgent: string,
  hasDisplayMedia: boolean,
): boolean {
  if (!hasDisplayMedia) return false;
  const chromiumFamily = /(?:Chrome|Chromium|Edg)\//.test(userAgent);
  const mobileChromium = /(?:CriOS|Android|Mobile)/.test(userAgent);
  return chromiumFamily && !mobileChromium;
}

function clamp(value: number, minimum = 0, maximum = 1): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function averageBand(
  bins: ArrayLike<number>,
  sampleRate: number,
  fftSize: number,
  minimumHz: number,
  maximumHz: number,
): number {
  const binWidth = sampleRate / fftSize;
  const first = Math.max(0, Math.floor(minimumHz / binWidth));
  const last = Math.min(bins.length - 1, Math.ceil(maximumHz / binWidth));
  if (last < first) return 0;

  let total = 0;
  for (let index = first; index <= last; index += 1) {
    total += bins[index] ?? 0;
  }
  return total / Math.max(1, last - first + 1) / 255;
}

function normalizeTempo(intervalSeconds: number): number | null {
  if (!Number.isFinite(intervalSeconds) || intervalSeconds <= 0) return null;
  let bpm = 60 / intervalSeconds;
  while (bpm < MIN_BPM) bpm *= 2;
  while (bpm > MAX_BPM) bpm /= 2;
  return bpm >= MIN_BPM && bpm <= MAX_BPM ? bpm : null;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
    : (sorted[middle] ?? 0);
}

/**
 * A deliberately small real-time onset tracker. It never stores audio samples:
 * callers provide one spectrum frame and receive short-lived musical features.
 */
export class LiveAudioTracker {
  private noveltyAverage = 0.035;
  private previousNovelty = 0;
  private lastOnsetSeconds = Number.NEGATIVE_INFINITY;
  private bpm = 120;
  private pulses: MusicalPulse[] = [];
  private quietSinceSeconds: number | null = null;
  private paused = false;
  private resyncUntilSeconds = 0;
  private generation = 0;

  reset(): void {
    this.noveltyAverage = 0.035;
    this.previousNovelty = 0;
    this.lastOnsetSeconds = Number.NEGATIVE_INFINITY;
    this.bpm = 120;
    this.pulses = [];
    this.quietSinceSeconds = null;
    this.paused = false;
    this.resyncUntilSeconds = 0;
    this.generation = 0;
  }

  private beginNewRhythmGeneration(timeSeconds: number): void {
    this.pulses = [];
    this.bpm = 120;
    this.lastOnsetSeconds = Number.NEGATIVE_INFINITY;
    this.previousNovelty = 0;
    this.resyncUntilSeconds = timeSeconds + RESYNC_WINDOW_SECONDS;
    this.generation += 1;
  }

  update(
    timeSeconds: number,
    bins: ArrayLike<number>,
    sampleRate: number,
    fftSize: number,
  ): LiveAudioFrame {
    const bass = averageBand(bins, sampleRate, fftSize, 45, 220);
    const vocals = averageBand(bins, sampleRate, fftSize, 260, 2_800);
    const brightness = averageBand(bins, sampleRate, fftSize, 3_200, 11_500);
    const snare = clamp(
      averageBand(bins, sampleRate, fftSize, 1_600, 7_200) * 0.78 +
        brightness * 0.22,
    );
    const energy = clamp(bass * 0.46 + vocals * 0.34 + brightness * 0.2);
    const novelty = clamp(bass * 0.56 + snare * 0.32 + brightness * 0.12);
    // Playback detection is deliberately independent of the vocal band. A
    // quiet instrumental, ambient passage, or drum break must keep the game
    // and its tempo grid alive just like a sung section does.
    const signalPresent =
      energy >= SIGNAL_THRESHOLD ||
      bass >= SIGNAL_THRESHOLD ||
      brightness >= SIGNAL_THRESHOLD ||
      novelty >= SIGNAL_THRESHOLD * 1.5;

    if (signalPresent) {
      if (this.paused) this.beginNewRhythmGeneration(timeSeconds);
      this.quietSinceSeconds = null;
      this.paused = false;
    } else {
      this.quietSinceSeconds ??= timeSeconds;
      if (timeSeconds - this.quietSinceSeconds >= PAUSE_AFTER_SECONDS) {
        this.paused = true;
      }
    }

    const rise = novelty - this.previousNovelty;
    const onsetThreshold = Math.max(0.11, this.noveltyAverage * 1.38);
    const onset =
      novelty >= onsetThreshold &&
      rise >= Math.max(0.025, this.noveltyAverage * 0.16) &&
      timeSeconds - this.lastOnsetSeconds >= MIN_ONSET_GAP_SECONDS;

    this.noveltyAverage = this.noveltyAverage * 0.94 + novelty * 0.06;
    this.previousNovelty = novelty;

    if (onset && !this.paused) {
      if (
        this.pulses.length >= 2 &&
        timeSeconds - this.lastOnsetSeconds >= RESYNC_AFTER_ONSET_GAP_SECONDS
      ) {
        this.beginNewRhythmGeneration(timeSeconds);
      }
      const strength = clamp(
        0.5 + (novelty - onsetThreshold) / Math.max(0.12, onsetThreshold),
        0.5,
        1,
      );
      this.pulses.push({
        timeSeconds,
        strength,
        type: bass >= snare * 0.92 ? "accent" : "onset",
      });
      if (this.pulses.length > MAX_PULSES) {
        this.pulses.splice(0, this.pulses.length - MAX_PULSES);
      }
      this.lastOnsetSeconds = timeSeconds;

      const recent = this.pulses.slice(-12);
      const candidates: number[] = [];
      for (let index = 1; index < recent.length; index += 1) {
        const candidate = normalizeTempo(
          recent[index].timeSeconds - recent[index - 1].timeSeconds,
        );
        if (candidate !== null) candidates.push(candidate);
      }
      if (candidates.length >= 3) {
        const estimate = median(candidates);
        this.bpm = this.bpm * 0.72 + estimate * 0.28;
      }
    }

    return {
      timeSeconds,
      energy,
      bass,
      snare,
      vocals,
      brightness,
      intensity: clamp(energy * 1.5 + Math.max(0, rise) * 0.8),
      bpm: this.bpm,
      beatAnchorSeconds: this.pulses.at(-1)?.timeSeconds ?? 0,
      pulses: this.pulses,
      playbackState: this.paused
        ? "paused"
        : timeSeconds < this.resyncUntilSeconds
          ? "resyncing"
          : "listening",
      generation: this.generation,
    };
  }
}
