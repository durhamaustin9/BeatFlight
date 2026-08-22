import {
  detectTempo,
  type MusicalPulse,
  type TempoAnalysis,
} from "./rhythm.ts";

export type MusicSectionType =
  | "intro"
  | "verse"
  | "chorus"
  | "drop"
  | "breakdown"
  | "bridge"
  | "outro";

export interface TempoPoint {
  readonly timeSeconds: number;
  readonly bpm: number;
  readonly anchorSeconds: number;
  readonly confidence: number;
}

export interface TrackFrame {
  readonly timeSeconds: number;
  readonly energy: number;
  readonly bass: number;
  readonly snare: number;
  readonly vocals: number;
  readonly brightness: number;
  /** Log-scaled dominant register estimate where 0 is low and 1 is high. */
  readonly pitch?: number;
  readonly pitchConfidence?: number;
  readonly intensity: number;
}

export interface MusicSection {
  readonly index: number;
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly type: MusicSectionType;
  readonly intensity: number;
  readonly bass: number;
  readonly snare: number;
  readonly vocals: number;
}

export interface TrackAnalysis extends TempoAnalysis {
  readonly durationSeconds: number;
  readonly frameStepSeconds: number;
  readonly frames: readonly TrackFrame[];
  readonly tempoMap: readonly TempoPoint[];
  readonly sections: readonly MusicSection[];
  readonly averages: {
    readonly bass: number;
    readonly snare: number;
    readonly vocals: number;
    readonly intensity: number;
  };
}

export interface TrackMoment extends TrackFrame {
  readonly bpm: number;
  readonly beatAnchorSeconds: number;
  readonly section: MusicSection;
  readonly sectionProgress: number;
  readonly climax: number;
}

export interface DirectedGameTuning {
  readonly difficulty: number;
  readonly surprise: boolean;
  readonly recovery: boolean;
  readonly pipeSpeed: number;
  readonly pipeSpacing: number;
  readonly pipeGap: number;
  readonly maxCenterShift: number;
}

const FRAME_SECONDS = 0.1;
const MIN_BPM = 70;
const MAX_BPM = 180;

function clamp(value: number, minimum = 0, maximum = 1): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function lerp(from: number, to: number, amount: number): number {
  return from + (to - from) * amount;
}

function percentile(values: Float32Array, portion: number): number {
  const sorted = Array.from(values).sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * portion))] ?? 1;
}

function estimateTempoInWindow(
  pulses: readonly MusicalPulse[],
  startSeconds: number,
  endSeconds: number,
  fallbackBpm: number,
): { bpm: number; confidence: number; anchorSeconds: number } {
  const local = pulses.filter(
    (pulse) => pulse.timeSeconds >= startSeconds && pulse.timeSeconds <= endSeconds,
  );
  if (local.length < 4) {
    const nearest = pulses.reduce<MusicalPulse | undefined>((best, pulse) =>
      Math.abs(pulse.timeSeconds - (startSeconds + endSeconds) / 2) <
      Math.abs((best?.timeSeconds ?? Number.POSITIVE_INFINITY) - (startSeconds + endSeconds) / 2)
        ? pulse
        : best,
    undefined);
    return {
      bpm: fallbackBpm,
      confidence: 0,
      anchorSeconds: nearest?.timeSeconds ?? startSeconds,
    };
  }

  const scores = new Float64Array(MAX_BPM - MIN_BPM + 1);
  for (let first = 0; first < local.length; first += 1) {
    for (let second = first + 1; second < Math.min(local.length, first + 7); second += 1) {
      const interval = local[second].timeSeconds - local[first].timeSeconds;
      if (interval <= 0) continue;
      let bpm = 60 / interval;
      while (bpm < MIN_BPM) bpm *= 2;
      while (bpm > MAX_BPM) bpm /= 2;
      const rounded = Math.round(bpm);
      if (rounded >= MIN_BPM && rounded <= MAX_BPM) {
        scores[rounded - MIN_BPM] +=
          (local[first].strength * local[second].strength) / (second - first);
      }
    }
  }

  let bestIndex = Math.round(clamp(fallbackBpm, MIN_BPM, MAX_BPM)) - MIN_BPM;
  let total = 0;
  for (let index = 0; index < scores.length; index += 1) {
    total += scores[index];
    if (scores[index] > scores[bestIndex]) bestIndex = index;
  }
  const bpm = bestIndex + MIN_BPM;
  const middle = (startSeconds + endSeconds) / 2;
  const anchor = local.reduce((best, pulse) =>
    pulse.strength - Math.abs(pulse.timeSeconds - middle) * 0.04 >
    best.strength - Math.abs(best.timeSeconds - middle) * 0.04
      ? pulse
      : best,
  local[0]);

  return {
    bpm,
    confidence: clamp(scores[bestIndex] / Math.max(0.001, total * 0.24)),
    anchorSeconds: anchor.timeSeconds,
  };
}

function buildTempoMap(
  tempo: TempoAnalysis,
  durationSeconds: number,
): TempoPoint[] {
  const points: TempoPoint[] = [];
  const stepSeconds = 4;
  let previousBpm = tempo.bpm;
  for (let time = 0; time < durationSeconds; time += stepSeconds) {
    const estimate = estimateTempoInWindow(
      tempo.pulses,
      Math.max(0, time - 6),
      Math.min(durationSeconds, time + 6),
      previousBpm,
    );
    const octaveCandidates = [estimate.bpm];
    if (estimate.bpm * 2 <= MAX_BPM) octaveCandidates.push(estimate.bpm * 2);
    if (estimate.bpm / 2 >= MIN_BPM) octaveCandidates.push(estimate.bpm / 2);
    const octaveAdjusted =
      time === 0
        ? estimate.bpm
        : octaveCandidates.reduce((best, candidate) =>
            Math.abs(candidate - previousBpm) < Math.abs(best - previousBpm)
              ? candidate
              : best,
          estimate.bpm);
    const targetBpm = clamp(octaveAdjusted, MIN_BPM, MAX_BPM);
    const maximumChange = estimate.confidence > 0.62 ? 24 : 10;
    const bpm =
      time === 0
        ? targetBpm
        : clamp(targetBpm, previousBpm - maximumChange, previousBpm + maximumChange);
    points.push({
      timeSeconds: time,
      bpm: Math.round(bpm * 10) / 10,
      anchorSeconds: estimate.anchorSeconds,
      confidence: estimate.confidence,
    });
    previousBpm = bpm;
  }
  return points.length > 0
    ? points
    : [{ timeSeconds: 0, bpm: tempo.bpm, anchorSeconds: tempo.offsetSeconds, confidence: tempo.confidence }];
}

function classifySection(
  index: number,
  count: number,
  intensity: number,
  bass: number,
  snare: number,
  vocals: number,
): MusicSectionType {
  if (index === 0) return "intro";
  if (index === count - 1) return "outro";
  if (intensity <= 0.3) return "breakdown";
  if (intensity >= 0.7 && bass >= 0.54 && snare >= 0.5) return "drop";
  if (intensity >= 0.62 && vocals >= 0.42) return "chorus";
  if (vocals >= 0.42) return "verse";
  return "bridge";
}

function buildSections(
  frames: readonly TrackFrame[],
  durationSeconds: number,
  bpm: number,
): MusicSection[] {
  const sectionSeconds = clamp((60 / bpm) * 8, 3.2, 6.5);
  const sectionCount = Math.max(1, Math.ceil(durationSeconds / sectionSeconds));
  const sections: MusicSection[] = [];
  for (let index = 0; index < sectionCount; index += 1) {
    const startSeconds = index * sectionSeconds;
    const endSeconds = Math.min(durationSeconds, startSeconds + sectionSeconds);
    const selected = frames.filter(
      (frame) => frame.timeSeconds >= startSeconds && frame.timeSeconds < endSeconds,
    );
    const divisor = Math.max(1, selected.length);
    const averages = selected.reduce(
      (total, frame) => ({
        intensity: total.intensity + frame.intensity / divisor,
        bass: total.bass + frame.bass / divisor,
        snare: total.snare + frame.snare / divisor,
        vocals: total.vocals + frame.vocals / divisor,
      }),
      { intensity: 0, bass: 0, snare: 0, vocals: 0 },
    );
    sections.push({
      index,
      startSeconds,
      endSeconds,
      type: classifySection(
        index,
        sectionCount,
        averages.intensity,
        averages.bass,
        averages.snare,
        averages.vocals,
      ),
      ...averages,
    });
  }
  return sections;
}

/**
 * Builds a full-song, local-only feature map. The band estimates are DSP
 * proxies rather than exported audio stems: low-frequency energy tracks bass,
 * fast high-band transients track snare/percussion, and mid-band sustained
 * energy estimates vocal presence.
 */
export function analyzeTrack(
  samples: Float32Array,
  sampleRate: number,
): TrackAnalysis {
  const tempo = detectTempo(samples, sampleRate);
  const durationSeconds = samples.length / sampleRate;
  if (samples.length < sampleRate * 2 || sampleRate <= 0) {
    const fallbackFrame: TrackFrame = {
      timeSeconds: 0,
      energy: 0,
      bass: 0,
      snare: 0,
      vocals: 0,
      brightness: 0,
      pitch: 0.5,
      pitchConfidence: 0,
      intensity: 0,
    };
    return {
      ...tempo,
      durationSeconds,
      frameStepSeconds: FRAME_SECONDS,
      frames: [fallbackFrame],
      tempoMap: buildTempoMap(tempo, durationSeconds),
      sections: [{
        index: 0,
        startSeconds: 0,
        endSeconds: durationSeconds,
        type: "intro",
        intensity: 0,
        bass: 0,
        snare: 0,
        vocals: 0,
      }],
      averages: { bass: 0, snare: 0, vocals: 0, intensity: 0 },
    };
  }

  const frameSize = Math.max(256, Math.round(sampleRate * FRAME_SECONDS));
  const frameCount = Math.ceil(samples.length / frameSize);
  const energyRaw = new Float32Array(frameCount);
  const bassRaw = new Float32Array(frameCount);
  const vocalRaw = new Float32Array(frameCount);
  const highRaw = new Float32Array(frameCount);
  const snareRaw = new Float32Array(frameCount);
  const pitchRaw = new Float32Array(frameCount);
  const bassAlpha = 1 - Math.exp((-2 * Math.PI * 180) / sampleRate);
  const vocalLowAlpha = 1 - Math.exp((-2 * Math.PI * 250) / sampleRate);
  const vocalHighAlpha = 1 - Math.exp((-2 * Math.PI * 3400) / sampleRate);
  const highAlpha = 1 - Math.exp((-2 * Math.PI * 2600) / sampleRate);
  let bassState = 0;
  let vocalLowState = 0;
  let vocalHighState = 0;
  let highState = 0;
  let previousHigh = 0;

  for (let frame = 0; frame < frameCount; frame += 1) {
    const start = frame * frameSize;
    const end = Math.min(samples.length, start + frameSize);
    let energySum = 0;
    let bassSum = 0;
    let vocalSum = 0;
    let highSum = 0;
    let transientSum = 0;
    let zeroCrossings = 0;
    let previousPitchSample = 0;
    for (let index = start; index < end; index += 1) {
      const sample = samples[index] ?? 0;
      bassState += bassAlpha * (sample - bassState);
      vocalLowState += vocalLowAlpha * (sample - vocalLowState);
      vocalHighState += vocalHighAlpha * (sample - vocalHighState);
      highState += highAlpha * (sample - highState);
      const vocalBand = vocalHighState - vocalLowState;
      const highBand = sample - highState;
      const highDifference = highBand - previousHigh;
      previousHigh = highBand;
      energySum += sample * sample;
      bassSum += bassState * bassState;
      vocalSum += vocalBand * vocalBand;
      highSum += highBand * highBand;
      transientSum += highDifference * highDifference;
      if (
        Math.abs(vocalBand) > 0.000_5 &&
        Math.sign(vocalBand) !== Math.sign(previousPitchSample) &&
        previousPitchSample !== 0
      ) {
        zeroCrossings += 1;
      }
      previousPitchSample = vocalBand;
    }
    const divisor = Math.max(1, end - start);
    energyRaw[frame] = Math.sqrt(energySum / divisor);
    bassRaw[frame] = Math.sqrt(bassSum / divisor);
    vocalRaw[frame] = Math.sqrt(vocalSum / divisor);
    highRaw[frame] = Math.sqrt(highSum / divisor);
    snareRaw[frame] = Math.sqrt(transientSum / divisor);
    const frequency = (zeroCrossings * sampleRate) / Math.max(1, divisor * 2);
    pitchRaw[frame] = clamp(
      Math.log2(Math.max(80, Math.min(1600, frequency)) / 80) /
        Math.log2(1600 / 80),
    );
  }

  const energyScale = Math.max(0.000_001, percentile(energyRaw, 0.93));
  const bassScale = Math.max(0.000_001, percentile(bassRaw, 0.92));
  const vocalScale = Math.max(0.000_001, percentile(vocalRaw, 0.92));
  const highScale = Math.max(0.000_001, percentile(highRaw, 0.92));
  const snareScale = Math.max(0.000_001, percentile(snareRaw, 0.96));
  const frames: TrackFrame[] = [];
  let smoothedIntensity = 0;
  for (let frame = 0; frame < frameCount; frame += 1) {
    const energy = clamp(energyRaw[frame] / energyScale);
    const bass = clamp(bassRaw[frame] / bassScale);
    const vocals = clamp(vocalRaw[frame] / vocalScale) * clamp(energy * 1.35);
    const brightness = clamp(highRaw[frame] / highScale);
    const snare = clamp(snareRaw[frame] / snareScale) * clamp(brightness * 1.3);
    const pitchConfidence = clamp(vocals * 1.15 - snare * 0.28);
    const targetIntensity = clamp(
      energy * 0.34 + bass * 0.2 + snare * 0.2 + vocals * 0.18 + brightness * 0.08,
    );
    smoothedIntensity = smoothedIntensity * 0.72 + targetIntensity * 0.28;
    frames.push({
      timeSeconds: frame * FRAME_SECONDS,
      energy,
      bass,
      snare,
      vocals,
      brightness,
      pitch: pitchConfidence > 0.12 ? pitchRaw[frame] : brightness,
      pitchConfidence,
      intensity: smoothedIntensity,
    });
  }

  const tempoMap = buildTempoMap(tempo, durationSeconds);
  const sections = buildSections(frames, durationSeconds, tempo.bpm);
  const divisor = Math.max(1, frames.length);
  const averages = frames.reduce(
    (total, frame) => ({
      bass: total.bass + frame.bass / divisor,
      snare: total.snare + frame.snare / divisor,
      vocals: total.vocals + frame.vocals / divisor,
      intensity: total.intensity + frame.intensity / divisor,
    }),
    { bass: 0, snare: 0, vocals: 0, intensity: 0 },
  );

  return {
    ...tempo,
    durationSeconds,
    frameStepSeconds: FRAME_SECONDS,
    frames,
    tempoMap,
    sections,
    averages,
  };
}

export function getTrackMomentAt(
  analysis: TrackAnalysis,
  timeSeconds: number,
): TrackMoment {
  const safeTime = clamp(timeSeconds, 0, analysis.durationSeconds);
  const frame =
    analysis.frames[
      Math.min(
        analysis.frames.length - 1,
        Math.floor(safeTime / analysis.frameStepSeconds),
      )
    ] ?? analysis.frames[0];
  let tempo = analysis.tempoMap[0];
  for (const point of analysis.tempoMap) {
    if (point.timeSeconds > safeTime) break;
    tempo = point;
  }
  let section = analysis.sections[0];
  for (const candidate of analysis.sections) {
    if (candidate.startSeconds > safeTime) break;
    section = candidate;
  }
  const sectionDuration = Math.max(0.001, section.endSeconds - section.startSeconds);
  const sectionProgress = clamp((safeTime - section.startSeconds) / sectionDuration);
  const sectionBoost = section.type === "chorus" || section.type === "drop" ? 0.18 : 0;
  return {
    ...frame,
    bpm: tempo.bpm,
    beatAnchorSeconds: tempo.anchorSeconds,
    section,
    sectionProgress,
    climax: clamp(frame.intensity * 0.62 + frame.snare * 0.14 + frame.bass * 0.12 + frame.vocals * 0.12 + sectionBoost),
  };
}

export function getDirectedGameTuning(
  moment: TrackMoment,
  score: number,
  durationSeconds: number,
): DirectedGameTuning {
  const progress = clamp((moment.timeSeconds - 8) / Math.max(70, durationSeconds * 0.72));
  const sectionBoost: Record<MusicSectionType, number> = {
    intro: -0.25,
    verse: 0,
    chorus: 0.16,
    drop: 0.22,
    breakdown: -0.24,
    bridge: 0.04,
    outro: 0.06,
  };
  const beatsPerSurpriseBlock = 8;
  const blockSeconds = (60 / moment.bpm) * beatsPerSurpriseBlock;
  const blockPosition =
    (moment.timeSeconds - moment.section.startSeconds) / Math.max(0.5, blockSeconds);
  const blockIndex = Math.max(0, Math.floor(blockPosition));
  const blockPhase = blockPosition - blockIndex;
  const highEnergySection = moment.section.type === "chorus" || moment.section.type === "drop";
  const surpriseModulo = score < 20 ? 5 : 3;
  const selectedBlock =
    (moment.section.index * 17 + blockIndex * 31 + Math.round(moment.section.bass * 100)) %
      surpriseModulo ===
    1;
  const surprise =
    score >= 10 && highEnergySection && selectedBlock && blockPhase >= 0.48 && blockPhase < 0.68;
  const recovery =
    score >= 10 && highEnergySection && selectedBlock && blockPhase >= 0.68 && blockPhase < 0.9;
  const rawDifficulty =
    0.18 + progress * 0.3 + moment.intensity * 0.38 + sectionBoost[moment.section.type] +
    (surprise ? 0.15 : 0) - (recovery ? 0.2 : 0);
  const difficulty = clamp(rawDifficulty, 0.08, 1);

  return {
    difficulty,
    surprise,
    recovery,
    pipeSpeed: lerp(104, 164, difficulty),
    pipeSpacing: lerp(168, 122, difficulty),
    pipeGap: lerp(114, 89, difficulty),
    maxCenterShift: lerp(25, surprise ? 50 : 45, difficulty),
  };
}
