export interface TempoAnalysis {
  readonly bpm: number;
  readonly offsetSeconds: number;
  readonly confidence: number;
  readonly pulses: readonly MusicalPulse[];
}

export interface MusicalPulse {
  readonly timeSeconds: number;
  readonly strength: number;
  readonly type: "accent" | "onset";
}

export interface TempoAnchor {
  readonly timeSeconds: number;
  readonly bpm: number;
  readonly anchorSeconds: number;
}

export interface BeatState {
  readonly beatIndex: number;
  readonly phase: number;
  readonly distanceSeconds: number;
  readonly isBreakBeat: boolean;
  readonly pulseId: number;
  readonly pulseType: "accent" | "beat" | "onset";
  readonly strength: number;
}

export interface RhythmTarget {
  readonly id: number;
  readonly timeSeconds: number;
  readonly strength: number;
  readonly type: "accent" | "beat" | "break" | "onset";
}

export interface FlightCourseObstacle {
  readonly id: number;
  readonly x: number;
  readonly gapCenterY: number;
}

export interface FlightCourseState {
  readonly birdCenterX: number;
  readonly birdCenterY: number;
  readonly velocityY: number;
  readonly pipeSpeed: number;
  readonly groundY: number;
  readonly gravity: number;
  readonly flapVelocity: number;
  readonly obstacles: readonly FlightCourseObstacle[];
}

export interface FlightRhythmTarget extends RhythmTarget {
  readonly cue: "lift" | "glide";
  readonly flapPower: number;
  readonly pipeId: number;
  readonly pipeX: number;
  readonly gapCenterY: number;
  readonly arrivalTimeSeconds: number;
}

export type RhythmJudgement = "perfect" | "good" | "miss";

const MIN_BPM = 70;
const MAX_BPM = 180;
const DEFAULT_BPM = 120;
const BREAK_BEAT_INTERVAL = 16;
const GATE_APPROACH_CLEARANCE = 40;
const GATE_CROSSING_SECONDS = 0.62;
// The engine's inset bird hitbox leaves 38 px of center travel in a 100 px
// gate. Four pixels of padding keeps the route safe without rejecting a
// necessary full-height jump near a gate edge.
const ACTIVE_GATE_SAFE_HALF_HEIGHT = 34;
// A full Beat Flight jump naturally settles over roughly one 140 BPM beat.
// Keeping the floor just below that beat preserves the original spacious
// controls while still allowing the planner to take a necessary song beat.
const MIN_LIFT_SPACING_SECONDS = 0.5;
const STABLE_CUE_HORIZON_SECONDS = 0.35;
const VISIBLE_CUE_HORIZON_SECONDS = 1.15;
const GRID_TARGET_ID_BASE = 2_000_000_000;

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function getBeatState(
  timeSeconds: number,
  bpm: number,
  offsetSeconds = 0,
  pulses: readonly MusicalPulse[] = [],
  tempoMap: readonly TempoAnchor[] = [],
): BeatState {
  const safeTime = Math.max(0, timeSeconds);
  let localBpm = bpm;
  let localAnchor = offsetSeconds;
  for (const point of tempoMap) {
    if (point.timeSeconds > safeTime) break;
    localBpm = point.bpm;
    localAnchor = point.anchorSeconds;
  }
  const safeBpm = clamp(Number.isFinite(localBpm) ? localBpm : DEFAULT_BPM, 40, 240);
  const beatDuration = 60 / safeBpm;
  const localBeatPosition = (safeTime - localAnchor) / beatDuration;
  const beatIndex = Math.max(0, Math.round(safeTime / beatDuration));
  const gridTime = localAnchor + Math.round(localBeatPosition) * beatDuration;
  const gridDistance = Math.abs(safeTime - gridTime);

  let nearestPulseIndex = -1;
  if (pulses.length > 0) {
    let low = 0;
    let high = pulses.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (pulses[middle].timeSeconds < safeTime) low = middle + 1;
      else high = middle;
    }

    const before = Math.max(0, low - 1);
    const after = Math.min(pulses.length - 1, low);
    nearestPulseIndex =
      Math.abs(pulses[before].timeSeconds - safeTime) <=
      Math.abs(pulses[after].timeSeconds - safeTime)
        ? before
        : after;
  }

  const nearestPulse =
    nearestPulseIndex >= 0 ? pulses[nearestPulseIndex] : undefined;
  const pulseDistance = nearestPulse
    ? Math.abs(safeTime - nearestPulse.timeSeconds)
    : Number.POSITIVE_INFINITY;
  const onsetWindow = Math.min(0.18, beatDuration * 0.4);
  const useMusicalPulse =
    nearestPulse !== undefined &&
    pulseDistance <= onsetWindow &&
    (pulseDistance <= gridDistance + 0.045 || nearestPulse.strength >= 0.72);
  const targetTime = useMusicalPulse ? nearestPulse.timeSeconds : gridTime;
  const targetBeatIndex = useMusicalPulse
    ? Math.max(0, Math.round(targetTime / beatDuration))
    : beatIndex;
  const signedPhase = (safeTime - targetTime) / beatDuration;

  return {
    beatIndex: targetBeatIndex,
    phase: ((signedPhase % 1) + 1) % 1,
    distanceSeconds: Math.abs(safeTime - targetTime),
    isBreakBeat:
      pulses.length === 0 &&
      targetBeatIndex > 0 &&
      (targetBeatIndex + 1) % BREAK_BEAT_INTERVAL === 0,
    pulseId: useMusicalPulse
      ? 1_000_000 + nearestPulseIndex
      : targetBeatIndex,
    pulseType: useMusicalPulse ? nearestPulse.type : "beat",
    strength: useMusicalPulse ? nearestPulse.strength : 0.45,
  };
}

export function judgeRhythmAction(beat: BeatState): RhythmJudgement {
  if (beat.distanceSeconds <= 0.075) {
    return "perfect";
  }

  if (beat.distanceSeconds <= 0.16) {
    return "good";
  }

  return "miss";
}

export function getUpcomingRhythmTargets(
  timeSeconds: number,
  bpm: number,
  offsetSeconds = 0,
  pulses: readonly MusicalPulse[] = [],
  tempoMap: readonly TempoAnchor[] = [],
  lookAheadSeconds = 2.4,
): readonly RhythmTarget[] {
  const safeTime = Math.max(0, timeSeconds);
  const windowStart = Math.max(0, safeTime - 0.22);
  const windowEnd = safeTime + Math.max(0.5, lookAheadSeconds);

  const pulseTargets: RhythmTarget[] = [];
  if (pulses.length > 0) {
    let low = 0;
    let high = pulses.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (pulses[middle].timeSeconds < windowStart) low = middle + 1;
      else high = middle;
    }

    for (
      let index = low;
      index < pulses.length && pulseTargets.length < 18;
      index += 1
    ) {
      const pulse = pulses[index];
      if (pulse.timeSeconds > windowEnd) break;
      pulseTargets.push({
        id: 1_000_000 + index,
        timeSeconds: pulse.timeSeconds,
        strength: pulse.strength,
        type: pulse.type,
      });
    }
  }

  let localBpm = bpm;
  let localAnchor = offsetSeconds;
  for (const point of tempoMap) {
    if (point.timeSeconds > safeTime) break;
    localBpm = point.bpm;
    localAnchor = point.anchorSeconds;
  }
  const safeBpm = clamp(Number.isFinite(localBpm) ? localBpm : DEFAULT_BPM, 40, 240);
  const beatDuration = 60 / safeBpm;
  const firstBeat = Math.floor((windowStart - localAnchor) / beatDuration);
  const gridTargets: RhythmTarget[] = [];
  for (let beatIndex = firstBeat; gridTargets.length < 12; beatIndex += 1) {
    const targetTime = localAnchor + beatIndex * beatDuration;
    if (targetTime > windowEnd) break;
    if (targetTime < windowStart) continue;
    const isBreak = beatIndex > 0 && (beatIndex + 1) % BREAK_BEAT_INTERVAL === 0;
    gridTargets.push({
      // Time-derived IDs remain unique when a full-song tempo map changes
      // anchors or BPM. Reusing a local beat index can otherwise make a later
      // section inherit an expired cue from the beginning of the song.
      id: GRID_TARGET_ID_BASE + Math.round(targetTime * 1_000),
      timeSeconds: targetTime,
      strength: isBreak ? 0.75 : 0.45,
      type: isBreak ? "break" : "beat",
    });
  }

  // Detected accents enrich the steady tempo grid; they never replace it.
  // That keeps the progression alive through instrumental, ambient, or
  // sustained passages where an onset detector may find very few events.
  const pulseSnapWindow = Math.min(0.18, beatDuration * 0.36);
  const merged = [
    ...pulseTargets,
    ...gridTargets.filter(
      (beat) =>
        !pulseTargets.some(
          (pulse) =>
            Math.abs(pulse.timeSeconds - beat.timeSeconds) <= pulseSnapWindow,
        ),
    ),
  ].sort((left, right) => left.timeSeconds - right.timeSeconds);

  return merged.slice(0, 18);
}

/** Adds musical subdivision options for the route planner without displaying
 * them unless the full-height flight model actually selects them. Sixteenth
 * notes give the course enough timing resolution while lift spacing prevents
 * them from turning into rapid-fire inputs. */
export function addRhythmSubdivisions(
  targets: readonly RhythmTarget[],
): readonly RhythmTarget[] {
  const candidates: RhythmTarget[] = [];
  for (const [index, target] of targets.entries()) {
    candidates.push(target);
    const next = targets[index + 1];
    if (next === undefined) continue;
    const gapSeconds = next.timeSeconds - target.timeSeconds;
    if (gapSeconds < 0.28 || gapSeconds > 0.9) continue;
    for (const [fraction, idBase] of [
      [0.25, 1_250_000_000],
      [0.5, 1_500_000_000],
      [0.75, 1_750_000_000],
    ] as const) {
      candidates.push({
        id: idBase + target.id,
        timeSeconds: target.timeSeconds + gapSeconds * fraction,
        strength: Math.max(
          fraction === 0.5 ? 0.34 : 0.3,
          (target.strength + next.strength) *
            (fraction === 0.5 ? 0.36 : 0.3),
        ),
        type: "beat",
      });
    }
  }
  return candidates;
}

/**
 * Turns a song's raw beat queue into course-aware instructions. The next gate
 * supplies the desired altitude while the song still decides exactly when an
 * instruction lands. A tiny projected flight simulation prevents every beat
 * from becoming a flap and produces an alternating lift/glide route.
 */
export function correlateRhythmTargetsToCourse(
  timeSeconds: number,
  targets: readonly RhythmTarget[],
  course: FlightCourseState,
  publishedTargets: readonly FlightRhythmTarget[] = [],
): readonly FlightRhythmTarget[] {
  const speed = Math.max(1, course.pipeSpeed);
  const obstacles = course.obstacles
    .filter((obstacle) => obstacle.x >= course.birdCenterX - 8)
    .map((obstacle) => ({
      ...obstacle,
      arrivalTimeSeconds:
        timeSeconds +
        (obstacle.x - course.birdCenterX - GATE_APPROACH_CLEARANCE) / speed,
    }))
    .sort((left, right) => left.arrivalTimeSeconds - right.arrivalTimeSeconds);

  if (obstacles.length === 0) return [];

  let simulatedTime = timeSeconds;
  let simulatedY = course.birdCenterY;
  let simulatedVelocity = course.velocityY;
  let lastSimulatedLiftTime =
    timeSeconds -
    clamp(
      (course.velocityY - course.flapVelocity) / course.gravity,
      0,
      1.2,
    );
  const correlated: FlightRhythmTarget[] = [];
  const publishedById = new Map(
    publishedTargets
      .filter(
        (target) =>
          target.timeSeconds <= timeSeconds + STABLE_CUE_HORIZON_SECONDS,
      )
      .map((target) => [target.id, target]),
  );
  const finalKnownGateTime =
    obstacles[obstacles.length - 1].arrivalTimeSeconds +
    GATE_CROSSING_SECONDS;

  for (const [targetIndex, target] of targets.entries()) {
    if (target.timeSeconds + 0.16 > finalKnownGateTime) break;
    if (target.timeSeconds < timeSeconds - 0.02) {
      const obstacle = obstacles[0];
      correlated.push({
        ...target,
        cue: "glide",
        flapPower: 0,
        pipeId: obstacle.id,
        pipeX: obstacle.x,
        gapCenterY: obstacle.gapCenterY,
        arrivalTimeSeconds: obstacle.arrivalTimeSeconds,
        strength: Math.max(target.strength, 0.42),
      });
      continue;
    }
    const stepSeconds = Math.max(0, target.timeSeconds - simulatedTime);
    simulatedY +=
      simulatedVelocity * stepSeconds +
      0.5 * course.gravity * stepSeconds * stepSeconds;
    simulatedVelocity = Math.min(
      320,
      simulatedVelocity + course.gravity * stepSeconds,
    );
    simulatedTime = Math.max(simulatedTime, target.timeSeconds);

    const obstacle = obstacles.find(
      (candidate) =>
        candidate.arrivalTimeSeconds + GATE_CROSSING_SECONDS >=
        target.timeSeconds + 0.3,
    );
    if (obstacle === undefined) break;
    const travelSeconds = Math.max(
      0.25,
      obstacle.arrivalTimeSeconds - timeSeconds,
    );
    const nextTargetTime = targets[targetIndex + 1]?.timeSeconds;
    const nextEligibleLiftTime = targets.find(
      (candidate, candidateIndex) =>
        candidateIndex > targetIndex &&
        candidate.timeSeconds - target.timeSeconds >=
          MIN_LIFT_SPACING_SECONDS,
    )?.timeSeconds;
    const gateSafeTime =
      obstacle.arrivalTimeSeconds + GATE_CROSSING_SECONDS;
    const checkpointTime = Math.min(
      gateSafeTime,
      nextTargetTime ?? target.timeSeconds + 0.48,
    );
    const checkpointSeconds = clamp(
      checkpointTime - target.timeSeconds,
      0.12,
      0.62,
    );
    const checkpointProgress = clamp(
      (checkpointTime - timeSeconds + 0.75) / travelSeconds,
      0,
      1,
    );
    const easedCheckpointProgress =
      checkpointProgress *
      checkpointProgress *
      (3 - 2 * checkpointProgress);
    const checkpointY =
      course.birdCenterY +
      (obstacle.gapCenterY - course.birdCenterY) * easedCheckpointProgress -
      5 * easedCheckpointProgress;
    const projectedGlideY =
      simulatedY +
      simulatedVelocity * checkpointSeconds +
      0.5 * course.gravity * checkpointSeconds * checkpointSeconds;
    const nextGateAtRisk = obstacles.find(
      (candidate) =>
        candidate.arrivalTimeSeconds <=
          target.timeSeconds + GATE_CROSSING_SECONDS &&
        candidate.arrivalTimeSeconds + GATE_CROSSING_SECONDS >
          target.timeSeconds,
    );
    // Do not demand that one flap solve a future gate when another playable
    // song subdivision arrives before that gate. The later cue can safely
    // continue the climb. Active gates are always checked immediately.
    const gateAtRisk =
      nextGateAtRisk !== undefined &&
      nextGateAtRisk.arrivalTimeSeconds > target.timeSeconds &&
      nextEligibleLiftTime !== undefined &&
      nextEligibleLiftTime < nextGateAtRisk.arrivalTimeSeconds
        ? undefined
        : nextGateAtRisk;
    const gateSafetySeconds =
      gateAtRisk === undefined
        ? 0
        : gateAtRisk.arrivalTimeSeconds > target.timeSeconds
          ? gateAtRisk.arrivalTimeSeconds - target.timeSeconds
          : gateAtRisk.arrivalTimeSeconds +
            GATE_CROSSING_SECONDS -
            target.timeSeconds;
    const projectedGateGlideY =
      simulatedY +
      simulatedVelocity * gateSafetySeconds +
      0.5 * course.gravity * gateSafetySeconds * gateSafetySeconds;
    const glideWouldHitGate =
      gateAtRisk !== undefined &&
      gateSafetySeconds > 0 &&
      projectedGateGlideY >
        gateAtRisk.gapCenterY + ACTIVE_GATE_SAFE_HALF_HEIGHT;
    const plannedLiftVelocity = course.flapVelocity;
    const projectedLiftY =
      simulatedY +
      plannedLiftVelocity * checkpointSeconds +
      0.5 * course.gravity * checkpointSeconds * checkpointSeconds;
    const liftApexY =
      plannedLiftVelocity < 0
        ? simulatedY -
          (plannedLiftVelocity * plannedLiftVelocity) / (2 * course.gravity)
        : simulatedY;
    const secondsToLiftApex =
      plannedLiftVelocity < 0
        ? -plannedLiftVelocity / course.gravity
        : 0;
    const gateLiftCheckSeconds =
      gateAtRisk === undefined || gateSafetySeconds <= 0
        ? 0
        : gateAtRisk.arrivalTimeSeconds > target.timeSeconds
          ? gateSafetySeconds
          : Math.min(gateSafetySeconds, secondsToLiftApex);
    const projectedGateLiftY =
      simulatedY +
      plannedLiftVelocity * gateLiftCheckSeconds +
      0.5 * course.gravity * gateLiftCheckSeconds * gateLiftCheckSeconds;
    const safeCeilingY = 24;
    const safeFloorY = course.groundY - 28;
    const liftStaysInBounds =
      liftApexY >= safeCeilingY &&
      projectedLiftY < safeFloorY &&
      (gateAtRisk === undefined ||
        gateSafetySeconds <= 0 ||
        (projectedGateLiftY >=
          gateAtRisk.gapCenterY - ACTIVE_GATE_SAFE_HALF_HEIGHT &&
          simulatedY +
            plannedLiftVelocity * gateSafetySeconds +
            0.5 * course.gravity * gateSafetySeconds * gateSafetySeconds <=
            gateAtRisk.gapCenterY + ACTIVE_GATE_SAFE_HALF_HEIGHT));
    const glideRisk =
      Math.abs(projectedGlideY - checkpointY) +
      Math.max(0, projectedGlideY - safeFloorY) * 3;
    const liftRisk =
      Math.abs(projectedLiftY - checkpointY) +
      Math.max(0, safeCeilingY - liftApexY) * 3;
    const glideLeavesRoute =
      projectedGlideY > checkpointY + 32 ||
      projectedGlideY < checkpointY - 38;
    const liftSpacingSeconds = target.timeSeconds - lastSimulatedLiftTime;
    const liftSpacingReady =
      liftSpacingSeconds >= MIN_LIFT_SPACING_SECONDS ||
      (liftSpacingSeconds >= 0.4 &&
        (simulatedY > checkpointY + 20 || glideWouldHitGate));
    const proposedCue =
      liftStaysInBounds &&
      liftSpacingReady &&
      (glideWouldHitGate ||
        (glideLeavesRoute && liftRisk < glideRisk) ||
        liftRisk + 42 < glideRisk) &&
      (simulatedVelocity > -90 || projectedGlideY > checkpointY + 18)
        ? "lift"
        : "glide";
    const published = publishedById.get(target.id);
    const cue = published?.cue ?? proposedCue;
    const appliedFlapPower = cue === "lift" ? 1 : 0;

    if (cue === "lift") {
      simulatedVelocity = course.flapVelocity * appliedFlapPower;
      lastSimulatedLiftTime = target.timeSeconds;
    }
    simulatedY = clamp(simulatedY, 24, course.groundY - 24);
    correlated.push({
      ...target,
      cue,
      flapPower: appliedFlapPower,
      pipeId: obstacle.id,
      pipeX: obstacle.x,
      gapCenterY: obstacle.gapCenterY,
      arrivalTimeSeconds: obstacle.arrivalTimeSeconds,
      strength: Math.max(target.strength, cue === "lift" ? 0.68 : 0.42),
    });
  }

  return correlated;
}

/**
 * Keeps instructions that have already entered the player's timeline stable.
 * Course geometry may continue moving, but a published beat cannot switch
 * between jump and coast from one animation frame to the next.
 */
export function stabilizeFlightRhythmTargets(
  previous: readonly FlightRhythmTarget[],
  proposed: readonly FlightRhythmTarget[],
  timeSeconds = 0,
): readonly FlightRhythmTarget[] {
  if (previous.length === 0) return proposed;
  const previousById = new Map(
    previous
      .filter(
        (target) =>
          target.timeSeconds <= timeSeconds + STABLE_CUE_HORIZON_SECONDS,
      )
      .map((target) => [target.id, target]),
  );
  const proposedIds = new Set(proposed.map((target) => target.id));
  const retained = previous.filter(
    (target) =>
      target.timeSeconds >= timeSeconds - 0.22 && !proposedIds.has(target.id),
  );
  const stabilized = proposed.map((target) => {
    const published = previousById.get(target.id);
    return published === undefined
      ? target
      : {
          ...target,
          cue: published.cue,
          flapPower: published.flapPower,
        };
  });
  return [...retained, ...stabilized].sort(
    (left, right) => left.timeSeconds - right.timeSeconds,
  );
}

/**
 * Commits only the near part of the lift line for display. Once a marker is
 * visible it cannot hop to a neighboring subdivision, and newly committed
 * markers must preserve the same comfortable spacing used by the planner.
 * Farther route candidates remain free to adapt without visibly vibrating.
 */
export function stabilizeVisibleLiftTargets(
  previous: readonly FlightRhythmTarget[],
  proposed: readonly FlightRhythmTarget[],
  timeSeconds: number,
): readonly FlightRhythmTarget[] {
  const proposedLifts = proposed.filter(
    (target) =>
      target.cue === "lift" &&
      target.timeSeconds >= timeSeconds - 0.22 &&
      target.timeSeconds <= timeSeconds + VISIBLE_CUE_HORIZON_SECONDS,
  );
  const proposedById = new Map(
    proposedLifts.map((target) => [target.id, target]),
  );
  const retained = previous
    .filter((target) => target.timeSeconds >= timeSeconds - 0.22)
    .map((target) => proposedById.get(target.id) ?? target)
    .sort((left, right) => left.timeSeconds - right.timeSeconds);
  const committed: FlightRhythmTarget[] = [];

  const addWhenSpaced = (target: FlightRhythmTarget) => {
    if (
      committed.every(
        (existing) =>
          Math.abs(existing.timeSeconds - target.timeSeconds) >=
          MIN_LIFT_SPACING_SECONDS,
      )
    ) {
      committed.push(target);
    }
  };

  for (const target of retained) addWhenSpaced(target);
  const retainedIds = new Set(committed.map((target) => target.id));
  for (const target of proposedLifts) {
    if (!retainedIds.has(target.id)) addWhenSpaced(target);
  }

  return committed.sort((left, right) => left.timeSeconds - right.timeSeconds);
}

export function getNearestFlightRhythmTarget(
  timeSeconds: number,
  targets: readonly FlightRhythmTarget[],
): FlightRhythmTarget | null {
  return targets.reduce<FlightRhythmTarget | null>((nearest, target) =>
    Math.abs(target.timeSeconds - timeSeconds) <
    Math.abs((nearest?.timeSeconds ?? Number.POSITIVE_INFINITY) - timeSeconds)
      ? target
      : nearest,
  null);
}

export function judgeCourseRhythmAction(
  timeSeconds: number,
  targets: readonly FlightRhythmTarget[],
): RhythmJudgement {
  const target = getNearestFlightRhythmTarget(timeSeconds, targets);
  if (target === null || Math.abs(target.timeSeconds - timeSeconds) > 0.16) {
    return "miss";
  }
  return Math.abs(target.timeSeconds - timeSeconds) <= 0.075
    ? "perfect"
    : "good";
}

/**
 * Estimates a steady beat from decoded mono PCM. It intentionally favors a
 * stable arcade pulse over musicological precision, and works best on tracks
 * with clear drums. The caller can always override the returned BPM.
 */
export function detectTempo(
  samples: Float32Array,
  sampleRate: number,
): TempoAnalysis {
  if (samples.length < sampleRate * 2 || sampleRate <= 0) {
    return {
      bpm: DEFAULT_BPM,
      offsetSeconds: 0,
      confidence: 0,
      pulses: [],
    };
  }

  // A short hop preserves transient timing well enough for local tempo maps;
  // a 1024-sample hop can quantize faster passages several BPM off target.
  const hopSize = 256;
  const frameCount = Math.floor(samples.length / hopSize);
  const energy = new Float32Array(frameCount);
  const brightness = new Float32Array(frameCount);

  for (let frame = 0; frame < frameCount; frame += 1) {
    let sum = 0;
    let differenceSum = 0;
    const start = frame * hopSize;
    for (let index = start; index < start + hopSize; index += 1) {
      const sample = samples[index] ?? 0;
      const previous = samples[index - 1] ?? sample;
      sum += sample * sample;
      differenceSum += (sample - previous) ** 2;
    }
    energy[frame] = Math.sqrt(sum / hopSize);
    brightness[frame] = Math.sqrt(differenceSum / hopSize);
  }

  const novelty = new Float32Array(frameCount);
  let noveltyMean = 0;
  for (let frame = 1; frame < frameCount; frame += 1) {
    const energyRise = Math.max(0, energy[frame] - energy[frame - 1]);
    const brightnessRise = Math.max(
      0,
      brightness[frame] - brightness[frame - 1],
    );
    novelty[frame] = energyRise * 0.58 + brightnessRise * 0.42;
    noveltyMean += novelty[frame];
  }
  noveltyMean /= Math.max(1, frameCount - 1);

  let variance = 0;
  for (const value of novelty) {
    variance += (value - noveltyMean) ** 2;
  }
  const threshold = noveltyMean + Math.sqrt(variance / frameCount) * 0.65;
  const peaks: number[] = [];

  for (let frame = 2; frame < frameCount - 2; frame += 1) {
    const value = novelty[frame];
    if (
      value >= threshold &&
      value >= novelty[frame - 1] &&
      value > novelty[frame + 1]
    ) {
      peaks.push(frame);
    }
  }

  if (peaks.length < 4) {
    return {
      bpm: DEFAULT_BPM,
      offsetSeconds: 0,
      confidence: 0,
      pulses: [],
    };
  }

  const scores = new Float64Array(MAX_BPM - MIN_BPM + 1);
  const frameDuration = hopSize / sampleRate;

  for (let first = 0; first < peaks.length; first += 1) {
    for (
      let second = first + 1;
      second < Math.min(peaks.length, first + 9);
      second += 1
    ) {
      const intervalSeconds = (peaks[second] - peaks[first]) * frameDuration;
      if (intervalSeconds <= 0) continue;

      let candidate = 60 / intervalSeconds;
      while (candidate < MIN_BPM) candidate *= 2;
      while (candidate > MAX_BPM) candidate /= 2;

      const rounded = Math.round(candidate);
      if (rounded >= MIN_BPM && rounded <= MAX_BPM) {
        scores[rounded - MIN_BPM] += 1 / (second - first);
      }
    }
  }

  let bestIndex = 0;
  let totalScore = 0;
  for (let index = 0; index < scores.length; index += 1) {
    totalScore += scores[index];
    if (scores[index] > scores[bestIndex]) bestIndex = index;
  }

  const bpm = bestIndex + MIN_BPM;
  const beatDuration = 60 / bpm;
  const phaseBins = 48;
  const phaseScores = new Float64Array(phaseBins);
  for (const peak of peaks) {
    const time = peak * frameDuration;
    const phase = ((time % beatDuration) + beatDuration) % beatDuration;
    const bin = Math.min(
      phaseBins - 1,
      Math.floor((phase / beatDuration) * phaseBins),
    );
    phaseScores[bin] += novelty[peak];
  }

  let bestPhase = 0;
  for (let index = 1; index < phaseScores.length; index += 1) {
    if (phaseScores[index] > phaseScores[bestPhase]) bestPhase = index;
  }

  const noveltyDeviation = Math.sqrt(variance / frameCount);
  const pulseCandidates = peaks.map((peak) => ({
    frame: peak,
    strength: clamp(
      (novelty[peak] - noveltyMean) / Math.max(0.000_001, noveltyDeviation * 3),
      0.18,
      1,
    ),
  }));
  const pulses: MusicalPulse[] = [];
  const minimumPulseGap = 0.085;
  for (const candidate of pulseCandidates) {
    const timeSeconds = candidate.frame * frameDuration;
    const previous = pulses.at(-1);
    if (
      previous !== undefined &&
      timeSeconds - previous.timeSeconds < minimumPulseGap
    ) {
      if (candidate.strength > previous.strength) {
        pulses[pulses.length - 1] = {
          timeSeconds,
          strength: candidate.strength,
          type: candidate.strength >= 0.68 ? "accent" : "onset",
        };
      }
      continue;
    }
    pulses.push({
      timeSeconds,
      strength: candidate.strength,
      type: candidate.strength >= 0.68 ? "accent" : "onset",
    });
  }

  return {
    bpm,
    offsetSeconds: (bestPhase / phaseBins) * beatDuration,
    confidence: clamp(scores[bestIndex] / Math.max(1, totalScore * 0.2), 0, 1),
    pulses,
  };
}
