import assert from "node:assert/strict";
import test from "node:test";

import {
  BIRD_HEIGHT,
  BIRD_WIDTH,
  FLAP_VELOCITY,
  GRAVITY,
  GROUND_Y,
  PIPE_WIDTH,
  createGameEngine,
} from "../src/game/engine.ts";
import {
  addRhythmSubdivisions,
  correlateRhythmTargetsToCourse,
  detectTempo,
  getBeatState,
  getUpcomingRhythmTargets,
  judgeCourseRhythmAction,
  judgeRhythmAction,
  stabilizeFlightRhythmTargets,
  stabilizeVisibleLiftTargets,
  type FlightRhythmTarget,
} from "../src/game/rhythm.ts";

test("labels regular and break beats", () => {
  const regular = getBeatState(7, 120);
  const breakBeat = getBeatState(7.5, 120);

  assert.equal(regular.beatIndex, 14);
  assert.equal(regular.isBreakBeat, false);
  assert.equal(breakBeat.beatIndex, 15);
  assert.equal(breakBeat.isBreakBeat, true);
  assert.equal(judgeRhythmAction(breakBeat), "perfect");
});

test("judges timing using the nearest beat", () => {
  assert.equal(judgeRhythmAction(getBeatState(2.04, 120)), "perfect");
  assert.equal(judgeRhythmAction(getBeatState(2.13, 120)), "good");
  assert.equal(judgeRhythmAction(getBeatState(2.24, 120)), "miss");
});

test("follows a musical onset between metronome beats", () => {
  const state = getBeatState(1.25, 120, 0, [
    { timeSeconds: 1.25, strength: 0.92, type: "accent" },
  ]);

  assert.equal(state.pulseType, "accent");
  assert.equal(state.distanceSeconds, 0);
  assert.equal(state.isBreakBeat, false);
  assert.equal(judgeRhythmAction(state), "perfect");
});

test("does not invent break beats when a song groove is available", () => {
  const state = getBeatState(7.5, 120, 0, [
    { timeSeconds: 7, strength: 0.7, type: "accent" },
  ]);

  assert.equal(state.isBreakBeat, false);
});

test("switches to the analyzed local tempo as the song changes", () => {
  const state = getBeatState(8.4, 120, 0, [], [
    { timeSeconds: 0, bpm: 120, anchorSeconds: 0 },
    { timeSeconds: 8, bpm: 150, anchorSeconds: 8 },
  ]);

  assert.ok(state.distanceSeconds < 0.001);
  assert.equal(judgeRhythmAction(state), "perfect");
});

test("detects a synthetic 120 BPM pulse", () => {
  const sampleRate = 44_100;
  const samples = new Float32Array(sampleRate * 12);

  for (let beat = 0; beat < 24; beat += 1) {
    const start = Math.round(beat * 0.5 * sampleRate);
    for (let index = 0; index < 100; index += 1) {
      samples[start + index] = 1 - index / 100;
    }
  }

  const result = detectTempo(samples, sampleRate);
  assert.ok(Math.abs(result.bpm - 120) <= 2, `detected ${result.bpm} BPM`);
  assert.ok(result.confidence > 0);
  assert.ok(result.pulses.length >= 20);
  assert.equal(result.pulses[0]?.type, "accent");
});

test("builds a visible queue of upcoming musical targets", () => {
  const targets = getUpcomingRhythmTargets(
    1,
    120,
    0,
    [
      { timeSeconds: 0.9, strength: 0.5, type: "onset" },
      { timeSeconds: 1.5, strength: 0.9, type: "accent" },
      { timeSeconds: 4, strength: 0.8, type: "accent" },
    ],
  );

  assert.deepEqual(
    targets.slice(0, 2).map(({ timeSeconds, type }) => ({ timeSeconds, type })),
    [
      { timeSeconds: 0.9, type: "onset" },
      { timeSeconds: 1.5, type: "accent" },
    ],
  );
  assert.ok(targets.some((target) => target.timeSeconds >= 3));
  for (let index = 1; index < targets.length; index += 1) {
    assert.ok(targets[index].timeSeconds - targets[index - 1].timeSeconds <= 0.6);
  }
});

test("keeps generating a tempo progression after detected accents run out", () => {
  const earlyAccents = [
    { timeSeconds: 1, strength: 0.9, type: "accent" as const },
    { timeSeconds: 2, strength: 0.7, type: "onset" as const },
  ];
  for (let timeSeconds = 8; timeSeconds <= 300; timeSeconds += 4) {
    const targets = getUpcomingRhythmTargets(
      timeSeconds,
      112,
      0,
      earlyAccents,
      [],
      4,
    );

    assert.ok(targets.length >= 7, `empty progression at ${timeSeconds}s`);
    assert.ok(targets[0].timeSeconds >= timeSeconds - 0.3);
    assert.ok((targets.at(-1)?.timeSeconds ?? 0) >= timeSeconds + 3.5);
  }
});

test("turns song beats into lift and glide cues for the next gate", () => {
  const course = {
    birdCenterX: 74,
    birdCenterY: 200,
    velocityY: -260,
    pipeSpeed: 120,
    groundY: 404,
    gravity: 900,
    flapVelocity: -270,
    obstacles: [{ id: 7, x: 314, gapCenterY: 300 }],
  };
  const cues = correlateRhythmTargetsToCourse(
    0,
    [
      { id: 1, timeSeconds: 0.1, strength: 0.5, type: "beat" as const },
      { id: 2, timeSeconds: 0.5, strength: 0.5, type: "beat" as const },
      { id: 3, timeSeconds: 0.9, strength: 0.8, type: "accent" as const },
      { id: 4, timeSeconds: 1.3, strength: 0.5, type: "beat" as const },
    ],
    course,
  );

  assert.equal(cues[0]?.cue, "glide");
  assert.equal(cues[0]?.pipeId, 7);
  assert.equal(cues.some((cue) => cue.cue === "lift"), true);
});

test("suppresses a jump whose full arc would cross the ceiling", () => {
  const cues = correlateRhythmTargetsToCourse(
    0,
    [
      { id: 1, timeSeconds: 0.1, strength: 0.7, type: "accent" },
      { id: 2, timeSeconds: 0.5, strength: 0.5, type: "beat" },
    ],
    {
      birdCenterX: 74,
      birdCenterY: 45,
      velocityY: -20,
      pipeSpeed: 120,
      groundY: 404,
      gravity: 900,
      flapVelocity: -270,
      obstacles: [{ id: 7, x: 194, gapCenterY: 105 }],
    },
  );

  assert.equal(cues[0]?.cue, "glide");
});

test("keeps a published jump cue stable while the course moves", () => {
  const published = {
    id: 11,
    timeSeconds: 2,
    strength: 0.7,
    type: "accent" as const,
    cue: "lift" as const,
    flapPower: 0.72,
    pipeId: 3,
    pipeX: 250,
    gapCenterY: 190,
    arrivalTimeSeconds: 3.2,
  };
  const replanned = {
    ...published,
    cue: "glide" as const,
    pipeX: 238,
  };

  const [stable] = stabilizeFlightRhythmTargets(
    [published],
    [replanned],
    1.7,
  );
  assert.equal(stable?.cue, "lift");
  assert.equal(stable?.flapPower, 0.72);
  assert.equal(stable?.pipeX, 238);
  assert.equal(stabilizeFlightRhythmTargets([published], [], 1.9).length, 1);
  assert.equal(stabilizeFlightRhythmTargets([published], [], 2.3).length, 0);
});

test("commits a steady, comfortably spaced visible jump line", () => {
  const target = (id: number, timeSeconds: number, cue: "lift" | "glide") => ({
    id,
    timeSeconds,
    strength: 0.7,
    type: "beat" as const,
    cue,
    flapPower: cue === "lift" ? 1 : 0,
    pipeId: 3,
    pipeX: 250,
    gapCenterY: 190,
    arrivalTimeSeconds: 3.2,
  });
  const committed = stabilizeVisibleLiftTargets(
    [],
    [target(1, 0.6, "lift"), target(2, 0.85, "lift"), target(3, 1.1, "lift")],
    0,
  );

  assert.deepEqual(committed.map((item) => item.id), [1, 3]);
  const retained = stabilizeVisibleLiftTargets(
    committed,
    [target(1, 0.6, "glide"), target(2, 0.85, "lift"), target(3, 1.1, "lift")],
    0.4,
  );
  assert.deepEqual(retained.map((item) => item.id), [1, 3]);
});

test("can fly an alternating course by following only the published progression", () => {
  const gatePattern = [0.2, 0.8, 0.35, 0.65, 0.1, 0.9];
  let gateIndex = 0;
  const engine = createGameEngine({
    random: () => gatePattern[gateIndex++ % gatePattern.length],
  });
  const firedTargets = new Set<number>();
  let plan: readonly FlightRhythmTarget[] = [];
  let timeSeconds = 0;
  const frameSeconds = 1 / 120;
  engine.flap();

  for (let frame = 0; frame < 2_160; frame += 1) {
    const state = engine.getState();
    const rawTargets = addRhythmSubdivisions(
      getUpcomingRhythmTargets(
        timeSeconds,
        140,
        0,
        [],
        [],
        2.4,
      ),
    );
    const proposed = correlateRhythmTargetsToCourse(
      timeSeconds,
      rawTargets,
      {
        birdCenterX: state.bird.x + BIRD_WIDTH / 2,
        birdCenterY: state.bird.y + BIRD_HEIGHT / 2,
        velocityY: state.bird.velocityY,
        pipeSpeed: state.tuning.pipeSpeed,
        groundY: GROUND_Y,
        gravity: GRAVITY,
        flapVelocity: FLAP_VELOCITY,
        obstacles: state.pipes.map((pipe) => ({
          id: pipe.id,
          x: pipe.x + PIPE_WIDTH / 2,
          gapCenterY: (pipe.gapTop + pipe.gapBottom) / 2,
        })),
      },
      plan,
    );
    plan = stabilizeFlightRhythmTargets(plan, proposed, timeSeconds);

    for (const target of plan) {
      if (
        target.cue === "lift" &&
        !firedTargets.has(target.id) &&
        target.timeSeconds >= timeSeconds - 0.02 &&
        target.timeSeconds <= timeSeconds + 0.009
      ) {
        engine.flap();
        firedTargets.add(target.id);
      }
    }

    engine.step(frameSeconds * 1_000);
    timeSeconds += frameSeconds;
  }

  assert.equal(engine.getState().phase, "playing");
  assert.ok(engine.getState().score >= 11);
});

test("rewards an on-beat survival flap even during an internal glide cue", () => {
  const glideCue = {
    id: 1,
    timeSeconds: 1,
    strength: 0.5,
    type: "beat" as const,
    cue: "glide" as const,
    flapPower: 0,
    pipeId: 2,
    pipeX: 220,
    gapCenterY: 250,
    arrivalTimeSeconds: 1.8,
  };

  assert.equal(judgeCourseRhythmAction(1.02, [glideCue]), "perfect");
  assert.equal(judgeCourseRhythmAction(1.3, [glideCue]), "miss");
});
