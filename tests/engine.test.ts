import assert from "node:assert/strict";
import test from "node:test";

import {
  BIRD_HEIGHT,
  FIRST_PIPE_X,
  GROUND_Y,
  MAX_FRAME_DELTA_MS,
  PIPE_GAP_TOP_MAX,
  PIPE_GAP_TOP_MIN,
  PIPE_SPACING,
  PIPE_WIDTH,
  createGameEngine,
} from "../src/game/engine.ts";

const FRAME_MS = 1000 / 60;

test("creates deterministic, correctly spaced gates", () => {
  const lowEngine = createGameEngine({ random: () => 0 });
  const highEngine = createGameEngine({ random: () => 1 });
  const lowState = lowEngine.getState();
  const highState = highEngine.getState();

  assert.equal(lowState.phase, "ready");
  assert.equal(lowState.pipes.length, 2);
  assert.equal(lowState.pipes[0]?.x, FIRST_PIPE_X);
  assert.equal(lowState.pipes[1]?.x, FIRST_PIPE_X + PIPE_SPACING);
  assert.equal(lowState.pipes[0]?.gapTop, PIPE_GAP_TOP_MIN);
  assert.equal(highState.pipes[0]?.gapTop, PIPE_GAP_TOP_MAX);
});

test("clamps long or invalid animation-frame deltas", () => {
  const engine = createGameEngine();
  engine.flap();

  assert.equal(engine.step(1000).deltaMs, MAX_FRAME_DELTA_MS);
  assert.equal(engine.step(Number.NaN).deltaMs, 0);
  assert.equal(engine.step(-10).deltaMs, 0);
});

test("lands exactly on the platform", () => {
  const engine = createGameEngine();
  engine.start();
  let state = engine.getState();

  for (let frame = 0; frame < 300 && state.phase !== "game-over"; frame += 1) {
    state = engine.step(FRAME_MS).state;
  }

  assert.equal(state.phase, "game-over");
  assert.equal(state.collision, "ground");
  assert.equal(state.bird.y, GROUND_Y - BIRD_HEIGHT);
  assert.equal(state.bird.velocityY, 0);
});

test("falls and settles after an airborne collision", () => {
  const engine = createGameEngine();
  engine.flap();
  let state = engine.getState();

  for (let frame = 0; frame < 240 && state.phase === "playing"; frame += 1) {
    engine.flap();
    state = engine.step(FRAME_MS).state;
  }

  assert.equal(state.phase, "dying");
  assert.equal(state.collision, "ceiling");

  const beforeIgnoredFlap = state.bird.velocityY;
  engine.flap();
  assert.equal(engine.getState().bird.velocityY, beforeIgnoredFlap);

  for (let frame = 0; frame < 300 && state.phase !== "game-over"; frame += 1) {
    state = engine.step(FRAME_MS).state;
  }

  assert.equal(state.phase, "game-over");
  assert.equal(state.bird.y, GROUND_Y - BIRD_HEIGHT);
});

test("can score repeatedly with controlled flight", () => {
  const engine = createGameEngine({ random: () => 0.5 });
  engine.flap();
  let state = engine.getState();

  for (
    let frame = 0;
    frame < 4000 && state.score < 3 && state.phase === "playing";
    frame += 1
  ) {
    const nextGate = state.pipes.find(
      (gate) => gate.x + PIPE_WIDTH > state.bird.x,
    );
    const targetY = nextGate
      ? (nextGate.gapTop + nextGate.gapBottom - BIRD_HEIGHT) / 2
      : 190;

    if (state.bird.y > targetY + 4 && state.bird.velocityY > 0) {
      engine.flap();
    }

    state = engine.step(FRAME_MS).state;
  }

  assert.equal(state.phase, "playing");
  assert.equal(state.score, 3);
});
