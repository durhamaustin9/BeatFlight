import assert from "node:assert/strict";
import test from "node:test";

import {
  analyzeTrack,
  getDirectedGameTuning,
  type TrackMoment,
} from "../src/game/music-analysis.ts";

test("builds a changing local tempo map for a variable-tempo song", () => {
  const sampleRate = 8_000;
  const durationSeconds = 30;
  const samples = new Float32Array(sampleRate * durationSeconds);

  for (let time = 0; time < durationSeconds;) {
    const bpm = time < 15 ? 120 : 150;
    const start = Math.round(time * sampleRate);
    for (let index = 0; index < 80 && start + index < samples.length; index += 1) {
      samples[start + index] += (1 - index / 80) * (time < 15 ? 0.65 : 1);
    }
    time += 60 / bpm;
  }

  const analysis = analyzeTrack(samples, sampleRate);
  const earlyTempo = analysis.tempoMap[0]?.bpm ?? 0;
  const lateTempo = analysis.tempoMap.at(-1)?.bpm ?? 0;

  assert.ok(earlyTempo >= 116 && earlyTempo <= 124, `early ${earlyTempo}`);
  assert.ok(lateTempo >= 145 && lateTempo <= 155, `late ${lateTempo}`);
  assert.ok(analysis.pulses.length > 50);
  assert.ok(analysis.sections.length > 4);
});

test("estimates a musical register for score-driven visuals", () => {
  const sampleRate = 8_000;
  const samples = new Float32Array(sampleRate * 3);
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = Math.sin((index / sampleRate) * 440 * Math.PI * 2) * 0.7;
  }

  const analysis = analyzeTrack(samples, sampleRate);
  const confidentFrames = analysis.frames.filter(
    (frame) => (frame.pitchConfidence ?? 0) > 0.12,
  );
  const averagePitch =
    confidentFrames.reduce((total, frame) => total + (frame.pitch ?? 0), 0) /
    Math.max(1, confidentFrames.length);

  assert.ok(confidentFrames.length > 0);
  assert.ok(averagePitch > 0.42 && averagePitch < 0.72, `${averagePitch}`);
});

test("raises difficulty for a chorus and schedules bounded switch-ups", () => {
  const section = {
    index: 1,
    startSeconds: 0,
    endSeconds: 12,
    type: "chorus" as const,
    intensity: 0.84,
    bass: 0.8,
    snare: 0.75,
    vocals: 0.72,
  };
  const moment: TrackMoment = {
    timeSeconds: 2.2,
    energy: 0.9,
    bass: 0.8,
    snare: 0.76,
    vocals: 0.72,
    brightness: 0.7,
    intensity: 0.84,
    bpm: 120,
    beatAnchorSeconds: 0,
    section,
    sectionProgress: 2.2 / 12,
    climax: 0.9,
  };

  const tuning = getDirectedGameTuning(moment, 25, 180);

  assert.equal(tuning.surprise, true);
  assert.ok(tuning.pipeSpeed <= 164);
  assert.ok(tuning.pipeGap >= 89);
  assert.ok(tuning.pipeSpacing >= 122);
  assert.ok(tuning.maxCenterShift <= 50);
});
