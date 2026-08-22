import assert from "node:assert/strict";
import test from "node:test";

import {
  LiveAudioTracker,
  shouldOfferComputerAudioCapture,
} from "../src/game/live-audio.ts";

const SAMPLE_RATE = 48_000;
const FFT_SIZE = 256;

function spectrum(level: number): Uint8Array {
  const bins = new Uint8Array(FFT_SIZE / 2);
  bins.fill(level, 1, 6);
  bins.fill(Math.round(level * 0.5), 7, 35);
  return bins;
}

test("estimates a stable live tempo without retaining raw audio", () => {
  const tracker = new LiveAudioTracker();
  let frame = tracker.update(0, spectrum(0), SAMPLE_RATE, FFT_SIZE);

  for (let beat = 0; beat < 10; beat += 1) {
    const time = beat * 0.5;
    tracker.update(Math.max(0, time - 0.08), spectrum(4), SAMPLE_RATE, FFT_SIZE);
    frame = tracker.update(time, spectrum(240), SAMPLE_RATE, FFT_SIZE);
    tracker.update(time + 0.08, spectrum(8), SAMPLE_RATE, FFT_SIZE);
  }

  assert.ok(frame.pulses.length >= 8);
  assert.ok(frame.bpm >= 116 && frame.bpm <= 124, `expected ~120 BPM, got ${frame.bpm}`);
  assert.ok(frame.bass > frame.brightness);
});

test("reset clears the live session timeline", () => {
  const tracker = new LiveAudioTracker();
  tracker.update(0, spectrum(220), SAMPLE_RATE, FFT_SIZE);
  tracker.reset();
  const frame = tracker.update(1, spectrum(0), SAMPLE_RATE, FFT_SIZE);

  assert.equal(frame.pulses.length, 0);
  assert.equal(frame.bpm, 120);
});

test("pauses after sustained silence and starts a fresh rhythm on resume", () => {
  const tracker = new LiveAudioTracker();
  tracker.update(0, spectrum(220), SAMPLE_RATE, FFT_SIZE);
  tracker.update(0.1, spectrum(0), SAMPLE_RATE, FFT_SIZE);
  const paused = tracker.update(3, spectrum(0), SAMPLE_RATE, FFT_SIZE);
  const resumed = tracker.update(3.1, spectrum(230), SAMPLE_RATE, FFT_SIZE);

  assert.equal(paused.playbackState, "paused");
  assert.equal(resumed.playbackState, "resyncing");
  assert.equal(resumed.generation, paused.generation + 1);
  assert.equal(resumed.pulses.length, 1);
});

test("keeps listening through a lyric-free instrumental passage", () => {
  const tracker = new LiveAudioTracker();
  const instrumental = new Uint8Array(FFT_SIZE / 2);
  instrumental.fill(36, 1, 5);
  instrumental.fill(28, 42, 62);

  tracker.update(0, instrumental, SAMPLE_RATE, FFT_SIZE);
  const frame = tracker.update(4, instrumental, SAMPLE_RATE, FFT_SIZE);

  assert.equal(frame.playbackState, "listening");
  assert.ok(frame.bass > 0);
  assert.ok(frame.vocals < frame.bass);
});

test("drops stale tempo after a long onset gap such as a seek or song skip", () => {
  const tracker = new LiveAudioTracker();
  let frame = tracker.update(0, spectrum(0), SAMPLE_RATE, FFT_SIZE);
  for (let beat = 0; beat < 6; beat += 1) {
    const time = beat * 0.5;
    tracker.update(Math.max(0, time - 0.08), spectrum(2), SAMPLE_RATE, FFT_SIZE);
    frame = tracker.update(time, spectrum(230), SAMPLE_RATE, FFT_SIZE);
    tracker.update(time + 0.08, spectrum(3), SAMPLE_RATE, FFT_SIZE);
  }
  const previousGeneration = frame.generation;
  tracker.update(4.2, spectrum(3), SAMPLE_RATE, FFT_SIZE);
  const changed = tracker.update(4.3, spectrum(245), SAMPLE_RATE, FFT_SIZE);

  assert.equal(changed.playbackState, "resyncing");
  assert.ok(changed.generation > previousGeneration);
  assert.equal(changed.pulses.length, 1);
  assert.equal(changed.bpm, 120);
});

test("only offers experimental computer audio on desktop Chromium", () => {
  assert.equal(
    shouldOfferComputerAudioCapture(
      "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/140.0 Safari/537.36",
      true,
    ),
    true,
  );
  assert.equal(
    shouldOfferComputerAudioCapture(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X) Gecko/20100101 Firefox/142.0",
      true,
    ),
    false,
  );
  assert.equal(
    shouldOfferComputerAudioCapture(
      "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15",
      true,
    ),
    false,
  );
  assert.equal(shouldOfferComputerAudioCapture("Chrome/140.0", false), false);
});
