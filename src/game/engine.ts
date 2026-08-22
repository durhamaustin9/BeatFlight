export type GamePhase = "ready" | "playing" | "dying" | "game-over";

export type CollisionReason = "ceiling" | "ground" | "pipe";

export type RandomSource = () => number;

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface HitboxInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface BirdState {
  readonly x: number;
  readonly y: number;
  readonly velocityY: number;
}

export interface PipePairState {
  readonly id: number;
  readonly x: number;
  readonly gapTop: number;
  readonly gapBottom: number;
  readonly scored: boolean;
}

export interface GameTuning {
  readonly pipeSpeed: number;
  readonly pipeSpacing: number;
  readonly pipeGap: number;
  readonly maxCenterShift: number;
}

export interface GameState {
  readonly phase: GamePhase;
  readonly bird: BirdState;
  readonly pipes: readonly PipePairState[];
  readonly score: number;
  readonly elapsedMs: number;
  readonly collision: CollisionReason | null;
  readonly tuning: GameTuning;
}

export type GameEvent =
  | {
      readonly type: "score";
      readonly score: number;
      readonly pipeId: number;
    }
  | {
      readonly type: "collision";
      readonly reason: CollisionReason;
    };

export interface StepResult {
  /** The frame delta accepted by the engine after clamping. */
  readonly deltaMs: number;
  readonly state: GameState;
  readonly events: readonly GameEvent[];
}

export interface EngineOptions {
  /**
   * Returns a value in the [0, 1) range. Values outside that range are
   * clamped, which keeps pipe gaps valid even with a custom source.
   */
  readonly random?: RandomSource;
}

export const VIEWPORT_WIDTH = 288;
export const VIEWPORT_HEIGHT = 512;
export const GROUND_Y = 404;
export const GROUND_HEIGHT = VIEWPORT_HEIGHT - GROUND_Y;

export const BIRD_WIDTH = 34;
export const BIRD_HEIGHT = 24;
export const BIRD_START_X = 57;
export const BIRD_START_Y = 244;
export const BIRD_HITBOX_INSETS: HitboxInsets = {
  top: 4,
  right: 6,
  bottom: 2,
  left: 6,
};

export const GRAVITY = 900;
export const FLAP_VELOCITY = -270;
export const MAX_FALL_VELOCITY = 300;

export const PIPE_WIDTH = 52;
export const PIPE_HEIGHT = 320;
export const PIPE_GAP = 100;
export const PIPE_GAP_TOP_MIN = 80;
export const PIPE_GAP_TOP_MAX = 221;
export const PIPE_SPEED = 120;
export const PIPE_SPACING = 144;
export const FIRST_PIPE_X = VIEWPORT_WIDTH + 200;
export const MIN_PIPE_SPEED = 96;
export const MAX_PIPE_SPEED = 158;
export const MIN_PIPE_GAP = 92;
export const MAX_PIPE_GAP = 116;
export const MIN_PIPE_SPACING = 132;
export const MAX_PIPE_SPACING = 172;
/** Minimum unobstructed flight time between the trailing and leading pipe edges. */
export const MIN_GATE_TRAVEL_SECONDS = 0.66;
export const MAX_PIPE_CENTER_SHIFT = 42;

export const MAX_FRAME_DELTA_MS = 50;
export const MAX_PHYSICS_STEP_MS = 1000 / 60;

interface MutableBirdState {
  x: number;
  y: number;
  velocityY: number;
}

interface MutablePipePairState {
  id: number;
  x: number;
  gapTop: number;
  gapSize: number;
  scored: boolean;
}

interface MutableGameState {
  phase: GamePhase;
  bird: MutableBirdState;
  pipes: MutablePipePairState[];
  score: number;
  elapsedMs: number;
  collision: CollisionReason | null;
}

export function getBirdHitbox(
  bird: Pick<BirdState, "x" | "y">,
): Rect {
  return {
    x: bird.x + BIRD_HITBOX_INSETS.left,
    y: bird.y + BIRD_HITBOX_INSETS.top,
    width:
      BIRD_WIDTH - BIRD_HITBOX_INSETS.left - BIRD_HITBOX_INSETS.right,
    height:
      BIRD_HEIGHT - BIRD_HITBOX_INSETS.top - BIRD_HITBOX_INSETS.bottom,
  };
}

export function getPipeHitboxes(
  pipe: Pick<PipePairState, "x" | "gapTop" | "gapBottom">,
): { readonly top: Rect; readonly bottom: Rect } {
  return {
    top: {
      x: pipe.x,
      y: 0,
      width: PIPE_WIDTH,
      height: pipe.gapTop,
    },
    bottom: {
      x: pipe.x,
      y: pipe.gapBottom,
      width: PIPE_WIDTH,
      height: GROUND_Y - pipe.gapBottom,
    },
  };
}

function intersects(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

function getPipeCollisionRects(
  pipe: Pick<PipePairState, "x" | "gapTop" | "gapBottom">,
): readonly Rect[] {
  const capHeight = 34;
  const shaftInset = 10;

  return [
    {
      x: pipe.x + shaftInset,
      y: 0,
      width: PIPE_WIDTH - shaftInset * 2,
      height: pipe.gapTop - capHeight,
    },
    {
      x: pipe.x,
      y: pipe.gapTop - capHeight,
      width: PIPE_WIDTH,
      height: capHeight,
    },
    {
      x: pipe.x,
      y: pipe.gapBottom,
      width: PIPE_WIDTH,
      height: capHeight,
    },
    {
      x: pipe.x + shaftInset,
      y: pipe.gapBottom + capHeight,
      width: PIPE_WIDTH - shaftInset * 2,
      height: GROUND_Y - pipe.gapBottom - capHeight,
    },
  ];
}

function clampFrameDelta(deltaMs: number): number {
  if (!Number.isFinite(deltaMs) || deltaMs <= 0) {
    return 0;
  }

  return Math.min(deltaMs, MAX_FRAME_DELTA_MS);
}

function clampNumber(value: number, minimum: number, maximum: number): number {
  if (!Number.isFinite(value)) return minimum;
  return Math.min(maximum, Math.max(minimum, value));
}

/** A DOM-free Beat Flight simulation whose coordinates are logical pixels. */
export class BeatFlightEngine {
  private readonly random: RandomSource;
  private state!: MutableGameState;
  private nextPipeId = 0;
  private tuning: GameTuning = {
    pipeSpeed: PIPE_SPEED,
    pipeSpacing: PIPE_SPACING,
    pipeGap: PIPE_GAP,
    maxCenterShift: 38,
  };

  constructor(options: EngineOptions = {}) {
    this.random = options.random ?? Math.random;
    this.reset();
  }

  getState(): GameState {
    return this.snapshot();
  }

  getTuning(): GameTuning {
    return { ...this.tuning };
  }

  /**
   * Applies music-directed difficulty within a conservative reachability
   * envelope. Spacing always provides enough travel time for the requested
   * speed, and adjacent gate centers cannot jump farther than a player can
   * reasonably correct between gates.
   */
  setTuning(tuning: Partial<GameTuning>): GameTuning {
    const pipeSpeed = clampNumber(
      tuning.pipeSpeed ?? this.tuning.pipeSpeed,
      MIN_PIPE_SPEED,
      MAX_PIPE_SPEED,
    );
    const minimumSpacingForSpeed = Math.max(
      MIN_PIPE_SPACING,
      PIPE_WIDTH + pipeSpeed * MIN_GATE_TRAVEL_SECONDS,
    );
    const pipeSpacing = clampNumber(
      tuning.pipeSpacing ?? this.tuning.pipeSpacing,
      minimumSpacingForSpeed,
      MAX_PIPE_SPACING,
    );
    const pipeGap = clampNumber(
      tuning.pipeGap ?? this.tuning.pipeGap,
      MIN_PIPE_GAP,
      MAX_PIPE_GAP,
    );
    const travelSeconds = (pipeSpacing - PIPE_WIDTH) / pipeSpeed;
    const reachableCenterShift = Math.min(
      MAX_PIPE_CENTER_SHIFT,
      26 + travelSeconds * 30,
    );
    const maxCenterShift = clampNumber(
      tuning.maxCenterShift ?? this.tuning.maxCenterShift,
      20,
      reachableCenterShift,
    );

    this.tuning = {
      pipeSpeed,
      pipeSpacing,
      pipeGap,
      maxCenterShift,
    };
    return this.getTuning();
  }

  reset(): GameState {
    this.nextPipeId = 0;
    this.tuning = {
      pipeSpeed: PIPE_SPEED,
      pipeSpacing: PIPE_SPACING,
      pipeGap: PIPE_GAP,
      maxCenterShift: 38,
    };
    const firstPipe = this.createPipe(FIRST_PIPE_X);
    this.state = {
      phase: "ready",
      bird: {
        x: BIRD_START_X,
        y: BIRD_START_Y,
        velocityY: 0,
      },
      pipes: [
        firstPipe,
        this.createPipe(FIRST_PIPE_X + PIPE_SPACING, firstPipe),
      ],
      score: 0,
      elapsedMs: 0,
      collision: null,
    };

    return this.snapshot();
  }

  /** Starts gravity and pipe movement without applying an automatic flap. */
  start(): GameState {
    if (this.state.phase === "ready") {
      this.state.phase = "playing";
    }

    return this.snapshot();
  }

  /**
   * Applies an upward impulse. Flapping from the ready screen also starts the
   * run so a canvas client can route its primary pointer/key action here.
   */
  flap(): GameState {
    if (this.state.phase === "dying" || this.state.phase === "game-over") {
      return this.snapshot();
    }

    this.state.phase = "playing";
    this.state.bird.velocityY = FLAP_VELOCITY;
    return this.snapshot();
  }

  /** Advances the simulation by a requestAnimationFrame delta in milliseconds. */
  step(deltaMs: number): StepResult {
    const acceptedDeltaMs = clampFrameDelta(deltaMs);
    const events: GameEvent[] = [];

    if (
      acceptedDeltaMs === 0 ||
      (this.state.phase !== "playing" && this.state.phase !== "dying")
    ) {
      return {
        deltaMs: acceptedDeltaMs,
        state: this.snapshot(),
        events,
      };
    }

    const substepCount = Math.max(
      1,
      Math.ceil(acceptedDeltaMs / MAX_PHYSICS_STEP_MS),
    );
    const substepMs = acceptedDeltaMs / substepCount;

    for (
      let substep = 0;
      substep < substepCount &&
      (this.state.phase === "playing" || this.state.phase === "dying");
      substep += 1
    ) {
      this.advance(substepMs, events);
    }

    return {
      deltaMs: acceptedDeltaMs,
      state: this.snapshot(),
      events,
    };
  }

  private advance(deltaMs: number, events: GameEvent[]): void {
    const deltaSeconds = deltaMs / 1000;
    const { bird } = this.state;

    bird.velocityY = Math.min(
      bird.velocityY + GRAVITY * deltaSeconds,
      MAX_FALL_VELOCITY,
    );
    bird.y += bird.velocityY * deltaSeconds;

    if (this.state.phase === "dying") {
      if (bird.y + BIRD_HEIGHT >= GROUND_Y) {
        bird.y = GROUND_Y - BIRD_HEIGHT;
        bird.velocityY = 0;
        this.state.phase = "game-over";
      }

      return;
    }

    for (const pipe of this.state.pipes) {
      pipe.x -= this.tuning.pipeSpeed * deltaSeconds;
    }

    this.state.elapsedMs += deltaMs;
    this.state.pipes = this.state.pipes.filter(
      (pipe) => pipe.x + PIPE_WIDTH >= 0,
    );
    this.ensureUpcomingPipe();

    const collision = this.findCollision();
    if (collision !== null) {
      this.finishRun(collision, events);
      return;
    }

    const birdHitbox = getBirdHitbox(bird);
    const birdCenterX = birdHitbox.x + birdHitbox.width / 2;

    for (const pipe of this.state.pipes) {
      if (!pipe.scored && pipe.x + PIPE_WIDTH / 2 <= birdCenterX) {
        pipe.scored = true;
        this.state.score += 1;
        events.push({
          type: "score",
          score: this.state.score,
          pipeId: pipe.id,
        });
      }
    }
  }

  private ensureUpcomingPipe(): void {
    if (this.state.pipes.length === 0) {
      this.state.pipes.push(this.createPipe(VIEWPORT_WIDTH));
    }

    let lastPipe = this.state.pipes[this.state.pipes.length - 1];

    while (lastPipe !== undefined && lastPipe.x <= VIEWPORT_WIDTH) {
      lastPipe = this.createPipe(
        lastPipe.x + this.tuning.pipeSpacing,
        lastPipe,
      );
      this.state.pipes.push(lastPipe);
    }
  }

  private findCollision(): CollisionReason | null {
    const birdHitbox = getBirdHitbox(this.state.bird);

    if (birdHitbox.y <= 0) {
      return "ceiling";
    }

    if (this.state.bird.y + BIRD_HEIGHT >= GROUND_Y) {
      return "ground";
    }

    for (const pipe of this.state.pipes) {
      const pipeHitboxes = getPipeCollisionRects({
        x: pipe.x,
        gapTop: pipe.gapTop,
        gapBottom: pipe.gapTop + pipe.gapSize,
      });

      if (pipeHitboxes.some((pipeHitbox) => intersects(birdHitbox, pipeHitbox))) {
        return "pipe";
      }
    }

    return null;
  }

  private finishRun(
    collision: CollisionReason,
    events: GameEvent[],
  ): void {
    this.state.collision = collision;

    if (collision === "ground") {
      this.state.phase = "game-over";
      this.state.bird.velocityY = 0;
      this.state.bird.y = GROUND_Y - BIRD_HEIGHT;
    } else {
      this.state.phase = "dying";
      this.state.bird.velocityY = Math.max(0, this.state.bird.velocityY);

      if (collision === "ceiling") {
        this.state.bird.y = -BIRD_HITBOX_INSETS.top;
      }
    }

    events.push({ type: "collision", reason: collision });
  }

  private createPipe(
    x: number,
    previous?: MutablePipePairState,
  ): MutablePipePairState {
    const randomValue = this.clampedRandom();
    const gapSize = this.tuning.pipeGap;
    const gapTopMaximum = GROUND_Y - 83 - gapSize;
    const rawCenter =
      PIPE_GAP_TOP_MIN + gapSize / 2 +
      randomValue * (gapTopMaximum - PIPE_GAP_TOP_MIN);
    const previousCenter = previous
      ? previous.gapTop + previous.gapSize / 2
      : rawCenter;
    const center = clampNumber(
      rawCenter,
      previousCenter - this.tuning.maxCenterShift,
      previousCenter + this.tuning.maxCenterShift,
    );
    const gapTop = Math.round(
      clampNumber(
        center - gapSize / 2,
        PIPE_GAP_TOP_MIN,
        gapTopMaximum,
      ),
    );

    const pipe = {
      id: this.nextPipeId,
      x,
      gapTop,
      gapSize,
      scored: false,
    };

    this.nextPipeId += 1;
    return pipe;
  }

  private clampedRandom(): number {
    const value = this.random();

    if (!Number.isFinite(value)) {
      return 0.5;
    }

    return Math.min(Math.max(value, 0), 1 - Number.EPSILON);
  }

  private snapshot(): GameState {
    return {
      phase: this.state.phase,
      bird: { ...this.state.bird },
      pipes: this.state.pipes.map((pipe) => ({
        id: pipe.id,
        x: pipe.x,
        gapTop: pipe.gapTop,
        gapBottom: pipe.gapTop + pipe.gapSize,
        scored: pipe.scored,
      })),
      score: this.state.score,
      elapsedMs: this.state.elapsedMs,
      collision: this.state.collision,
      tuning: { ...this.tuning },
    };
  }
}

export function createGameEngine(options: EngineOptions = {}): BeatFlightEngine {
  return new BeatFlightEngine(options);
}
