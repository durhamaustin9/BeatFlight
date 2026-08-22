"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import {
  BIRD_HEIGHT,
  BIRD_START_X,
  BIRD_START_Y,
  BIRD_WIDTH,
  FLAP_VELOCITY,
  GRAVITY,
  GROUND_Y,
  PIPE_HEIGHT,
  PIPE_WIDTH,
  VIEWPORT_HEIGHT,
  VIEWPORT_WIDTH,
  createGameEngine,
  type BeatFlightEngine,
  type GameState,
} from "@/game/engine";
import {
  addRhythmSubdivisions,
  correlateRhythmTargetsToCourse,
  getBeatState,
  getNearestFlightRhythmTarget,
  getUpcomingRhythmTargets,
  judgeCourseRhythmAction,
  judgeRhythmAction,
  stabilizeFlightRhythmTargets,
  stabilizeVisibleLiftTargets,
  type FlightRhythmTarget,
  type MusicalPulse,
  type RhythmJudgement,
} from "@/game/rhythm";
import {
  analyzeTrack,
  getDirectedGameTuning,
  getTrackMomentAt,
  type TrackAnalysis,
  type TrackMoment,
} from "@/game/music-analysis";
import {
  LiveAudioTracker,
  shouldOfferComputerAudioCapture,
  type LiveAudioFrame,
} from "@/game/live-audio";
import {
  BEAT_FLIGHT_COMMAND_EVENT,
  type BeatFlightCommandId,
} from "@/game/commands";

type GameTheme = "grid" | "neon" | "maze" | "score";

interface VisualTheme {
  readonly id: GameTheme;
}

interface HudState {
  readonly phase: GameState["phase"];
  readonly score: number;
  readonly best: number;
}

interface RhythmHud {
  readonly beat: number;
  readonly combo: number;
  readonly cue: "accent" | "beat" | "resync";
  readonly judgement: RhythmJudgement | "ready";
  readonly points: number;
}

interface HitFeedback {
  readonly judgement: RhythmJudgement;
  readonly startedAtMs: number;
}

interface JudgedFlap {
  readonly judgement: RhythmJudgement;
}

interface DirectorHud {
  readonly bpm: number;
  readonly difficulty: number;
  readonly section: string;
  readonly state: "flow" | "recovery" | "surprise";
}

type AudioMode = "none" | "local" | "live-system" | "live-microphone";
type LiveSyncKind = "system" | "microphone";

const STORAGE_PREFIX = "beat-flight";
const BEST_SCORE_KEY = `${STORAGE_PREFIX}-best-score`;
const SOUND_KEY = `${STORAGE_PREFIX}-sound-enabled`;
const THEME_KEY = `${STORAGE_PREFIX}-theme`;
const DEFAULT_BPM = 120;
const GAME_OVER_INPUT_LOCK_MS = 450;
const BASE_LOOP_WIDTH = 48;
const RHYTHM_LOOKAHEAD_SECONDS = 2.4;
const DEFAULT_VISUALS: VisualTheme = {
  id: "grid",
};

function chooseVisualTheme(id: GameTheme): VisualTheme {
  return { id };
}

function createLiveTrackMoment(frame: LiveAudioFrame): TrackMoment {
  const sectionSeconds = Math.max(4, (60 / frame.bpm) * 16);
  const sectionIndex = Math.floor(frame.timeSeconds / sectionSeconds);
  const sectionStart = sectionIndex * sectionSeconds;
  const sectionType =
    frame.intensity >= 0.72
      ? "drop"
      : frame.intensity <= 0.2
        ? "breakdown"
        : "verse";

  return {
    timeSeconds: frame.timeSeconds,
    energy: frame.energy,
    bass: frame.bass,
    snare: frame.snare,
    vocals: frame.vocals,
    brightness: frame.brightness,
    intensity: frame.intensity,
    bpm: frame.bpm,
    beatAnchorSeconds: frame.beatAnchorSeconds,
    section: {
      index: sectionIndex,
      startSeconds: sectionStart,
      endSeconds: sectionStart + sectionSeconds,
      type: sectionType,
      intensity: frame.intensity,
      bass: frame.bass,
      snare: frame.snare,
      vocals: frame.vocals,
    },
    sectionProgress: (frame.timeSeconds - sectionStart) / sectionSeconds,
    climax: Math.min(
      1,
      frame.intensity * 0.64 + frame.bass * 0.18 + frame.snare * 0.18,
    ),
  };
}

function getThemeColors(theme: GameTheme) {
  switch (theme) {
    case "grid":
      return {
        accent: "#32ff3f",
        accentSoft: "#9cff45",
        ink: "#050a18",
        panel: "rgb(3 13 42 / 92%)",
        secondary: "#31cfff",
        text: "#ffffff",
      };
    case "neon":
      return {
        accent: "#ff4fc8",
        accentSoft: "#69f7ff",
        ink: "#090514",
        panel: "rgb(10 5 28 / 94%)",
        secondary: "#69f7ff",
        text: "#ffffff",
      };
    case "maze":
      return {
        accent: "#ff875c",
        accentSoft: "#ffd6a1",
        ink: "#040712",
        panel: "rgb(4 8 22 / 95%)",
        secondary: "#54e5ff",
        text: "#ffffff",
      };
    case "score":
      return {
        accent: "#ffcf70",
        accentSoft: "#fff3cf",
        ink: "#090b18",
        panel: "rgb(10 12 29 / 95%)",
        secondary: "#79e8ff",
        text: "#ffffff",
      };
  }
}

function getThemeCopy(theme: GameTheme) {
  switch (theme) {
    case "grid":
      return {
        gameOver: "RUN CRASHED",
        ready: "GRID RUSH",
        retry: "TAP TO REBOOT",
        start: "TAP TO JUMP",
        subtitle: "CLEAR THE GATES",
      };
    case "neon":
      return {
        gameOver: "AFTERBURN LOST",
        ready: "NEON AFTERBURN",
        retry: "TAP TO RELAUNCH",
        start: "TAP TO IGNITE",
        subtitle: "CHASE THE HORIZON",
      };
    case "maze":
      return {
        gameOver: "PATH COLLAPSED",
        ready: "NULL MAZE",
        retry: "TAP TO REFORM",
        start: "TAP TO PHASE",
        subtitle: "FOLLOW THE SIGNAL",
      };
    case "score":
      return {
        gameOver: "CODA REACHED",
        ready: "LIVING SCORE",
        retry: "TAP TO PLAY DA CAPO",
        start: "TAP TO PLAY",
        subtitle: "FLY THROUGH THE MUSIC",
      };
  }
}

function StereoIcon({ muted }: { readonly muted: boolean }) {
  return (
    <svg
      aria-hidden="true"
      className="game-audio-icon"
      fill="none"
      viewBox="0 0 24 24"
    >
      <path d="M3.5 9h4l5-4v14l-5-4h-4z" fill="currentColor" />
      <path
        d="M15.5 8.25a5 5 0 0 1 0 7.5M18.25 5.5a8.75 8.75 0 0 1 0 13"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.8"
      />
      {muted && (
        <g className="game-audio-icon-cross">
          <path d="M4 4 20 20M20 4 4 20" />
        </g>
      )}
    </svg>
  );
}

function drawScore(
  context: CanvasRenderingContext2D,
  score: number,
  y: number,
  size = 34,
  centerX = VIEWPORT_WIDTH / 2,
  theme: GameTheme = "grid",
): void {
  const colors = getThemeColors(theme);
  context.save();
  context.font = `1000 ${size}px Impact, "Arial Black", sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "top";
  context.lineJoin = "round";
  context.lineWidth = Math.max(3, Math.round(size * 0.14));
  context.strokeStyle = colors.ink;
  context.fillStyle = colors.accentSoft;
  context.strokeText(String(Math.max(0, Math.trunc(score))), centerX, y);
  context.fillText(String(Math.max(0, Math.trunc(score))), centerX, y);
  context.restore();
}

function drawGameOverPanel(
  context: CanvasRenderingContext2D,
  score: number,
  best: number,
  theme: GameTheme,
): void {
  const colors = getThemeColors(theme);
  const copy = getThemeCopy(theme);
  context.save();
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.lineJoin = "round";
  context.font = '1000 27px Impact, "Arial Black", sans-serif';
  context.lineWidth = 6;
  context.strokeStyle = colors.ink;
  context.fillStyle = colors.accent;
  context.strokeText(copy.gameOver, VIEWPORT_WIDTH / 2, 154);
  context.fillText(copy.gameOver, VIEWPORT_WIDTH / 2, 154);

  context.fillStyle = colors.panel;
  context.strokeStyle = colors.accent;
  context.lineWidth = 3;
  context.beginPath();
  context.roundRect(42, 192, 204, 126, 3);
  context.fill();
  context.stroke();

  context.fillStyle = colors.secondary;
  context.font = '800 10px ui-rounded, "Arial Rounded MT Bold", Arial, sans-serif';
  context.fillText("RUN", 96, 216);
  context.fillText("BEST", 192, 216);
  drawScore(context, score, 229, 24, 96, theme);
  drawScore(context, best, 229, 24, 192, theme);

  context.fillStyle = colors.text;
  context.font = '800 12px ui-rounded, "Arial Rounded MT Bold", Arial, sans-serif';
  context.fillText(copy.retry, VIEWPORT_WIDTH / 2, 292);
  context.restore();
}

function drawGridBackground(
  context: CanvasRenderingContext2D,
  renderTimeMs: number,
  audioEnergy: number,
): void {
  const pulse = Math.min(1, audioEnergy * 1.7);
  const scroll = (renderTimeMs * 0.018) % 64;
  const gradient = context.createLinearGradient(0, 0, 0, VIEWPORT_HEIGHT);
  gradient.addColorStop(0, `rgb(${4 + Math.round(pulse * 10)} 43 139)`);
  gradient.addColorStop(0.72, "#075bd5");
  gradient.addColorStop(1, "#02142f");
  context.fillStyle = gradient;
  context.fillRect(0, 0, VIEWPORT_WIDTH, VIEWPORT_HEIGHT);

  context.save();
  context.globalAlpha = 0.3 + pulse * 0.2;
  context.strokeStyle = "#35bfff";
  context.lineWidth = 1;
  for (let x = -64 + scroll; x < VIEWPORT_WIDTH + 64; x += 64) {
    context.strokeRect(Math.round(x), 42, 52, 78);
    context.strokeRect(Math.round(x + 24), 152, 84, 112);
    context.strokeRect(Math.round(x - 16), 312, 66, 92);
  }
  context.restore();

  context.save();
  context.globalAlpha = 0.15 + pulse * 0.24;
  context.fillStyle = "#56dcff";
  context.beginPath();
  context.moveTo(0, 310);
  context.bezierCurveTo(74, 278 - pulse * 18, 126, 334, 210, 298);
  context.bezierCurveTo(250, 280, 274, 286, VIEWPORT_WIDTH, 270);
  context.lineTo(VIEWPORT_WIDTH, 324);
  context.lineTo(0, 338);
  context.closePath();
  context.fill();
  context.restore();
}

function drawGridGate(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  height: number,
  capAtBottom: boolean,
): void {
  const capY = capAtBottom ? y + height - 20 : y;
  context.save();
  context.shadowColor = "#21c8ff";
  context.shadowBlur = 10;
  context.fillStyle = "#030814";
  context.strokeStyle = "#ffffff";
  context.lineWidth = 3;
  context.fillRect(x + 8, y, PIPE_WIDTH - 16, height);
  context.strokeRect(x + 8, y, PIPE_WIDTH - 16, height);
  context.fillStyle = "#086be8";
  context.fillRect(x + 14, y, 7, height);
  context.fillStyle = "#030814";
  context.fillRect(x, capY, PIPE_WIDTH, 20);
  context.strokeRect(x, capY, PIPE_WIDTH, 20);
  context.restore();
}

function drawGridPlatform(
  context: CanvasRenderingContext2D,
  groundOffset: number,
  audioEnergy: number,
): void {
  context.save();
  context.fillStyle = "#03102a";
  context.fillRect(0, GROUND_Y, VIEWPORT_WIDTH, VIEWPORT_HEIGHT - GROUND_Y);
  context.strokeStyle = "#ffffff";
  context.lineWidth = 3;
  context.beginPath();
  context.moveTo(0, GROUND_Y + 1);
  context.lineTo(VIEWPORT_WIDTH, GROUND_Y + 1);
  context.stroke();
  context.strokeStyle = audioEnergy > 0.35 ? "#4bff4f" : "#1ec8ff";
  context.lineWidth = 1;
  for (let x = -48 - groundOffset; x < VIEWPORT_WIDTH + 48; x += 48) {
    context.strokeRect(Math.round(x), GROUND_Y + 10, 48, 42);
  }
  context.restore();
}

function drawGridCharacter(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  rotationDegrees = 0,
): void {
  const centerX = Math.round(x) + BIRD_WIDTH / 2;
  const centerY = Math.round(y) + BIRD_HEIGHT / 2;
  context.save();
  context.translate(centerX, centerY);
  context.rotate((rotationDegrees * Math.PI) / 180);
  context.shadowColor = "#43ff3d";
  context.shadowBlur = 9;
  context.fillStyle = "#20ee2c";
  context.strokeStyle = "#050914";
  context.lineWidth = 4;
  context.fillRect(-17, -17, 34, 34);
  context.strokeRect(-17, -17, 34, 34);
  context.fillStyle = "#08142c";
  context.fillRect(-9, -9, 18, 18);
  context.strokeStyle = "#9dff48";
  context.lineWidth = 3;
  context.strokeRect(-9, -9, 18, 18);
  context.fillStyle = "#ffffff";
  context.fillRect(-3, -3, 6, 6);
  context.restore();
}

function drawNeonBackground(
  context: CanvasRenderingContext2D,
  renderTimeMs: number,
  audioEnergy: number,
): void {
  const pulse = Math.min(1, audioEnergy * 1.9);
  const gradient = context.createLinearGradient(0, 0, 0, VIEWPORT_HEIGHT);
  gradient.addColorStop(0, "#050713");
  gradient.addColorStop(0.42, `rgb(${27 + Math.round(pulse * 20)} 8 62)`);
  gradient.addColorStop(0.72, "#3a0a58");
  gradient.addColorStop(1, "#080815");
  context.fillStyle = gradient;
  context.fillRect(0, 0, VIEWPORT_WIDTH, VIEWPORT_HEIGHT);

  context.save();
  for (let index = 0; index < 38; index += 1) {
    const x = (index * 83 + 17) % VIEWPORT_WIDTH;
    const y = (index * 47 + 23) % 250;
    const shimmer = 0.22 + Math.sin(renderTimeMs / 310 + index) * 0.18;
    context.globalAlpha = shimmer;
    context.fillStyle = index % 4 === 0 ? "#ff68d3" : "#a7faff";
    context.fillRect(x, y, index % 4 === 0 ? 2 : 1, 1);
  }
  context.restore();

  context.save();
  context.translate(VIEWPORT_WIDTH / 2 + 34, 265);
  context.shadowColor = "#ff4fc8";
  context.shadowBlur = 24 + pulse * 22;
  const sun = context.createLinearGradient(0, -64, 0, 64);
  sun.addColorStop(0, "#fff0a6");
  sun.addColorStop(0.42, "#ff6ac9");
  sun.addColorStop(1, "#7c35ff");
  context.fillStyle = sun;
  context.beginPath();
  context.arc(0, 0, 62 + pulse * 3, 0, Math.PI * 2);
  context.fill();
  context.globalCompositeOperation = "destination-out";
  for (let y = 4; y < 58; y += 9) {
    context.fillRect(-68, y, 136, 2 + y / 24);
  }
  context.restore();

  context.save();
  const mountainOffset = (renderTimeMs * 0.009) % 96;
  context.fillStyle = "#160726";
  context.strokeStyle = "#5b2a86";
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(-96 - mountainOffset, GROUND_Y);
  for (let x = -96 - mountainOffset; x <= VIEWPORT_WIDTH + 96; x += 48) {
    const peak = GROUND_Y - 56 - ((Math.abs(Math.round(x / 48)) * 23) % 70);
    context.lineTo(x + 24, peak);
    context.lineTo(x + 48, GROUND_Y - 18);
  }
  context.lineTo(VIEWPORT_WIDTH + 96, GROUND_Y);
  context.closePath();
  context.fill();
  context.stroke();
  context.globalAlpha = 0.5;
  context.strokeStyle = "#ff4fc8";
  context.beginPath();
  context.moveTo(0, GROUND_Y - 1);
  context.lineTo(VIEWPORT_WIDTH, GROUND_Y - 1);
  context.stroke();
  context.restore();
}

function drawNeonGate(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  height: number,
  capAtBottom: boolean,
): void {
  const capY = capAtBottom ? y + height - 24 : y;
  context.save();
  const railColor = capAtBottom ? "#67f6ff" : "#ff4fc8";
  const railGradient = context.createLinearGradient(x, 0, x + PIPE_WIDTH, 0);
  railGradient.addColorStop(0, "#090514");
  railGradient.addColorStop(0.48, "#241042");
  railGradient.addColorStop(1, "#090514");
  context.shadowColor = railColor;
  context.shadowBlur = 18;
  context.fillStyle = railGradient;
  context.strokeStyle = railColor;
  context.lineWidth = 3;
  context.beginPath();
  context.roundRect(x + 14, y, PIPE_WIDTH - 28, height, 8);
  context.fill();
  context.stroke();
  context.globalAlpha = 0.72;
  context.strokeStyle = "#ffffff";
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(x + 21, y);
  context.lineTo(x + 21, y + height);
  context.stroke();
  context.globalAlpha = 1;
  context.fillStyle = "#10081f";
  context.strokeStyle = railColor;
  context.lineWidth = 3;
  context.beginPath();
  context.roundRect(x + 1, capY, PIPE_WIDTH - 2, 24, 6);
  context.fill();
  context.stroke();
  context.fillStyle = railColor;
  context.fillRect(x + 11, capY + 10, PIPE_WIDTH - 22, 4);
  context.restore();
}

function drawNeonPlatform(
  context: CanvasRenderingContext2D,
  groundOffset: number,
  audioEnergy: number,
): void {
  context.save();
  context.fillStyle = "#060511";
  context.fillRect(0, GROUND_Y, VIEWPORT_WIDTH, VIEWPORT_HEIGHT - GROUND_Y);
  context.shadowColor = "#69f7ff";
  context.shadowBlur = 14;
  context.strokeStyle = audioEnergy > 0.35 ? "#ff4fc8" : "#69f7ff";
  context.lineWidth = 3;
  context.beginPath();
  context.moveTo(0, GROUND_Y + 1);
  context.lineTo(VIEWPORT_WIDTH, GROUND_Y + 1);
  context.stroke();
  context.shadowBlur = 0;
  context.lineWidth = 1;
  context.strokeStyle = "#6637c9";
  context.globalAlpha = 0.72;
  for (let y = GROUND_Y + 14; y < VIEWPORT_HEIGHT; y += 18) {
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(VIEWPORT_WIDTH, y);
    context.stroke();
  }
  for (let x = -48 - groundOffset; x < VIEWPORT_WIDTH + 48; x += 48) {
    context.beginPath();
    context.moveTo(VIEWPORT_WIDTH / 2, GROUND_Y);
    context.lineTo(x, VIEWPORT_HEIGHT);
    context.stroke();
  }
  context.globalAlpha = 1;
  context.fillStyle = "#ff4fc8";
  for (let x = -56 - groundOffset; x < VIEWPORT_WIDTH + 56; x += 56) {
    context.fillRect(Math.round(x), GROUND_Y + 15, 21, 2);
  }
  context.restore();
}

function drawNeonCharacter(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  rotationDegrees = 0,
): void {
  const centerX = Math.round(x) + BIRD_WIDTH / 2;
  const centerY = Math.round(y) + BIRD_HEIGHT / 2;
  context.save();
  context.translate(centerX, centerY);
  context.rotate((rotationDegrees * Math.PI) / 180);
  context.shadowColor = "#ff4fc8";
  context.shadowBlur = 18;
  context.fillStyle = "#f7f1ff";
  context.beginPath();
  context.moveTo(21, 0);
  context.lineTo(-8, -10);
  context.lineTo(-18, -16);
  context.lineTo(-13, -3);
  context.lineTo(-20, 0);
  context.lineTo(-13, 3);
  context.lineTo(-18, 16);
  context.lineTo(-8, 10);
  context.closePath();
  context.fill();
  context.strokeStyle = "#69f7ff";
  context.lineWidth = 2;
  context.stroke();
  context.fillStyle = "#ff4fc8";
  context.beginPath();
  context.arc(2, 0, 5, 0, Math.PI * 2);
  context.fill();
  context.shadowColor = "#69f7ff";
  context.fillStyle = "#69f7ff";
  context.fillRect(-27, -4, 12, 2);
  context.fillRect(-31, 2, 17, 2);
  context.restore();
}

function drawMazeBackground(
  context: CanvasRenderingContext2D,
  renderTimeMs: number,
  audioEnergy: number,
): void {
  const pulse = Math.min(1, audioEnergy * 1.8);
  const voidGradient = context.createRadialGradient(
    VIEWPORT_WIDTH * 0.7,
    VIEWPORT_HEIGHT * 0.42,
    12,
    VIEWPORT_WIDTH * 0.7,
    VIEWPORT_HEIGHT * 0.42,
    VIEWPORT_HEIGHT * 0.72,
  );
  voidGradient.addColorStop(0, `rgb(16 31 ${48 + Math.round(pulse * 18)})`);
  voidGradient.addColorStop(0.52, "#080d20");
  voidGradient.addColorStop(1, "#03050d");
  context.fillStyle = voidGradient;
  context.fillRect(0, 0, VIEWPORT_WIDTH, VIEWPORT_HEIGHT);

  context.save();
  context.globalAlpha = 0.22 + pulse * 0.16;
  context.strokeStyle = "#54e5ff";
  context.lineWidth = 1;
  context.translate(246, 126);
  for (let radius = 22; radius <= 108; radius += 17) {
    context.beginPath();
    context.arc(0, 0, radius, -1.25, 2.48);
    context.stroke();
  }
  context.restore();

  const offset = (renderTimeMs * 0.014) % 72;
  context.save();
  context.shadowBlur = 8 + pulse * 10;
  context.lineWidth = 1.5;
  for (let row = 0; row < 8; row += 1) {
    const y = 34 + row * 58;
    context.strokeStyle = row % 3 === 0 ? "#ff875c" : "#54e5ff";
    context.shadowColor = context.strokeStyle;
    context.globalAlpha = row % 2 === 0 ? 0.42 : 0.24;
    for (let x = -90 - offset; x < VIEWPORT_WIDTH + 90; x += 90) {
      const cellX = x + (row % 2) * 45;
      context.beginPath();
      context.moveTo(cellX, y + 20);
      context.lineTo(cellX, y);
      context.lineTo(cellX + 34, y);
      context.quadraticCurveTo(cellX + 42, y, cellX + 42, y + 8);
      context.lineTo(cellX + 42, y + 22);
      context.lineTo(cellX + 68, y + 22);
      context.stroke();
    }
  }
  context.restore();

  context.save();
  for (let index = 0; index < 18; index += 1) {
    const x = ((index * 61 - offset * 0.7 + 390) % 390) - 24;
    const y = 62 + (index % 7) * 57;
    context.fillStyle = index % 4 === 0 ? "#ff875c" : "#54e5ff";
    context.shadowColor = context.fillStyle;
    context.shadowBlur = 7;
    context.globalAlpha = 0.36 + Math.sin(renderTimeMs / 360 + index) * 0.18;
    context.beginPath();
    context.arc(x, y, index % 5 === 0 ? 2.2 : 1.2, 0, Math.PI * 2);
    context.fill();
  }
  context.restore();
}

function drawMazeGate(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  height: number,
  capAtBottom: boolean,
): void {
  const capY = capAtBottom ? y + height - 28 : y;
  context.save();
  const signalColor = capAtBottom ? "#54e5ff" : "#ff875c";
  const monolith = context.createLinearGradient(x, 0, x + PIPE_WIDTH, 0);
  monolith.addColorStop(0, "#030610");
  monolith.addColorStop(0.5, "#16203a");
  monolith.addColorStop(1, "#030610");
  context.fillStyle = monolith;
  context.strokeStyle = signalColor;
  context.shadowColor = context.strokeStyle;
  context.shadowBlur = 12;
  context.lineWidth = 2.5;
  context.beginPath();
  context.roundRect(x + 12, y, PIPE_WIDTH - 24, height, 3);
  context.fill();
  context.stroke();
  context.shadowBlur = 0;
  context.strokeStyle = "rgb(255 255 255 / 34%)";
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(x + PIPE_WIDTH / 2, y);
  context.lineTo(x + PIPE_WIDTH / 2, y + height);
  context.stroke();
  context.fillStyle = "#070b18";
  context.strokeStyle = signalColor;
  context.lineWidth = 3;
  context.beginPath();
  context.moveTo(x + 1, capY + 7);
  context.lineTo(x + 8, capY);
  context.lineTo(x + PIPE_WIDTH - 8, capY);
  context.lineTo(x + PIPE_WIDTH - 1, capY + 7);
  context.lineTo(x + PIPE_WIDTH - 1, capY + 21);
  context.lineTo(x + PIPE_WIDTH - 8, capY + 28);
  context.lineTo(x + 8, capY + 28);
  context.lineTo(x + 1, capY + 21);
  context.closePath();
  context.fill();
  context.stroke();
  context.fillStyle = signalColor;
  context.beginPath();
  context.arc(x + PIPE_WIDTH / 2, capY + 14, 3.5, 0, Math.PI * 2);
  context.fill();
  context.strokeStyle = "#ffffff";
  context.globalAlpha = 0.5;
  context.beginPath();
  context.arc(x + PIPE_WIDTH / 2, capY + 14, 7, 0, Math.PI * 2);
  context.stroke();
  context.restore();
}

function drawMazePlatform(
  context: CanvasRenderingContext2D,
  groundOffset: number,
): void {
  context.save();
  const floor = context.createLinearGradient(0, GROUND_Y, 0, VIEWPORT_HEIGHT);
  floor.addColorStop(0, "#111a30");
  floor.addColorStop(1, "#03050c");
  context.fillStyle = floor;
  context.fillRect(0, GROUND_Y, VIEWPORT_WIDTH, VIEWPORT_HEIGHT - GROUND_Y);
  const edge = context.createLinearGradient(0, 0, VIEWPORT_WIDTH, 0);
  edge.addColorStop(0, "#54e5ff");
  edge.addColorStop(0.5, "#ff875c");
  edge.addColorStop(1, "#54e5ff");
  context.strokeStyle = edge;
  context.shadowColor = "#54e5ff";
  context.shadowBlur = 10;
  context.lineWidth = 3;
  context.beginPath();
  context.moveTo(0, GROUND_Y + 1);
  context.lineTo(VIEWPORT_WIDTH, GROUND_Y + 1);
  context.stroke();
  context.shadowBlur = 0;
  context.strokeStyle = "rgb(84 229 255 / 30%)";
  context.lineWidth = 1;
  for (let x = -42 - groundOffset; x < VIEWPORT_WIDTH + 42; x += 42) {
    context.beginPath();
    context.moveTo(Math.round(x), GROUND_Y + 5);
    context.lineTo(Math.round(x + 18), VIEWPORT_HEIGHT);
    context.stroke();
  }
  for (let y = GROUND_Y + 18; y < VIEWPORT_HEIGHT; y += 18) {
    context.globalAlpha = 1 - (y - GROUND_Y) / 150;
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(VIEWPORT_WIDTH, y);
    context.stroke();
  }
  context.restore();
}

function drawMazeCharacter(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  rotationDegrees = 0,
): void {
  const centerX = Math.round(x) + BIRD_WIDTH / 2;
  const centerY = Math.round(y) + BIRD_HEIGHT / 2;
  context.save();
  context.translate(centerX, centerY);
  context.rotate((rotationDegrees * Math.PI) / 180);
  context.shadowColor = "#54e5ff";
  context.shadowBlur = 15;
  context.strokeStyle = "#54e5ff";
  context.lineWidth = 2;
  context.beginPath();
  context.ellipse(0, 0, 24, 10, -0.3, 0, Math.PI * 2);
  context.stroke();
  context.strokeStyle = "#ff875c";
  context.beginPath();
  context.ellipse(0, 0, 12, 23, 0.45, 0, Math.PI * 2);
  context.stroke();
  const core = context.createRadialGradient(-5, -6, 2, 0, 0, 17);
  core.addColorStop(0, "#ffffff");
  core.addColorStop(0.38, "#ffd6a1");
  core.addColorStop(1, "#ff875c");
  context.fillStyle = core;
  context.beginPath();
  context.arc(0, 0, 14, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = "#07101f";
  context.beginPath();
  context.arc(3, -2, 4, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = "#54e5ff";
  context.beginPath();
  context.arc(4, -3, 1.5, 0, Math.PI * 2);
  context.fill();
  context.restore();
}

function drawScoreNote(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
  stemUp = true,
): void {
  context.save();
  context.translate(x, y);
  context.fillStyle = color;
  context.strokeStyle = color;
  context.lineWidth = Math.max(1.5, size * 0.13);
  context.beginPath();
  context.ellipse(0, 0, size, size * 0.68, -0.28, 0, Math.PI * 2);
  context.fill();
  const stemX = stemUp ? size * 0.78 : -size * 0.78;
  const stemEndY = stemUp ? -size * 3.25 : size * 3.25;
  context.beginPath();
  context.moveTo(stemX, 0);
  context.lineTo(stemX, stemEndY);
  context.stroke();
  context.beginPath();
  context.moveTo(stemX, stemEndY);
  context.bezierCurveTo(
    stemX + (stemUp ? size * 1.45 : -size * 1.45),
    stemEndY + (stemUp ? size * 0.5 : -size * 0.5),
    stemX + (stemUp ? size * 1.35 : -size * 1.35),
    stemEndY + (stemUp ? size * 1.45 : -size * 1.45),
    stemX + (stemUp ? size * 0.25 : -size * 0.25),
    stemEndY + (stemUp ? size * 1.75 : -size * 1.75),
  );
  context.stroke();
  context.restore();
}

function drawScoreBackground(
  context: CanvasRenderingContext2D,
  renderTimeMs: number,
  audioEnergy: number,
  moment: TrackMoment | null,
): void {
  const pulse = Math.min(1, audioEnergy * 1.9);
  const gradient = context.createLinearGradient(0, 0, 0, VIEWPORT_HEIGHT);
  gradient.addColorStop(0, "#070817");
  gradient.addColorStop(0.5, `rgb(${16 + Math.round(pulse * 10)} 19 43)`);
  gradient.addColorStop(1, "#090b18");
  context.fillStyle = gradient;
  context.fillRect(0, 0, VIEWPORT_WIDTH, VIEWPORT_HEIGHT);

  const scroll = (renderTimeMs * 0.024) % 92;
  const staffCenters = [88, 212, 336];
  context.save();
  context.strokeStyle = "rgb(255 243 207 / 48%)";
  context.shadowColor = "#ffcf70";
  context.shadowBlur = 4 + pulse * 8;
  context.lineWidth = 1.15;
  for (const center of staffCenters) {
    for (let line = -2; line <= 2; line += 1) {
      const y = center + line * 11;
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(VIEWPORT_WIDTH, y);
      context.stroke();
    }
    for (let x = -scroll; x < VIEWPORT_WIDTH + 92; x += 92) {
      context.globalAlpha = 0.24;
      context.beginPath();
      context.moveTo(x, center - 24);
      context.lineTo(x, center + 24);
      context.stroke();
    }
  }
  context.restore();

  context.save();
  context.fillStyle = "rgb(255 243 207 / 70%)";
  context.font = '42px "Times New Roman", "Apple Symbols", serif';
  context.textBaseline = "middle";
  for (const center of staffCenters) {
    context.fillText("𝄞", 8 - scroll * 0.08, center - 2);
  }
  context.restore();

  const pitch = moment?.pitch ?? moment?.brightness ?? 0.5;
  const bandStrengths = [
    moment?.bass ?? audioEnergy * 0.7,
    moment?.vocals ?? audioEnergy * 0.5,
    moment?.brightness ?? audioEnergy * 0.6,
  ];
  context.save();
  context.globalCompositeOperation = "screen";
  for (let index = 0; index < 14; index += 1) {
    const band = index % 3;
    const strength = bandStrengths[band];
    const x = ((index * 57 - scroll * 1.8 + 360) % 360) - 28;
    const center = staffCenters[(index + band) % staffCenters.length];
    const registerOffset =
      band === 0
        ? 18 - strength * 14
        : band === 1
          ? 5 - pitch * 22
          : -12 - strength * 15;
    const snappedY = Math.round((center + registerOffset) / 5.5) * 5.5;
    context.globalAlpha = 0.14 + strength * 0.46;
    context.shadowColor = band === 1 ? "#79e8ff" : "#ffcf70";
    context.shadowBlur = 5 + strength * 10;
    drawScoreNote(
      context,
      x,
      snappedY,
      3.2 + strength * 2.2,
      band === 1 ? "#79e8ff" : "#ffcf70",
      index % 2 === 0,
    );
  }
  context.restore();

  if (moment?.section.type === "chorus" || moment?.section.type === "drop") {
    context.save();
    context.globalAlpha = 0.08 + moment.climax * 0.11;
    context.fillStyle = "#ffcf70";
    for (let y = 0; y < VIEWPORT_HEIGHT; y += 36) {
      context.fillRect(0, y, VIEWPORT_WIDTH, 1);
    }
    context.restore();
  }
}

function drawScoreGate(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  height: number,
  capAtBottom: boolean,
): void {
  const capY = capAtBottom ? y + height - 28 : y;
  context.save();
  context.shadowColor = capAtBottom ? "#79e8ff" : "#ffcf70";
  context.shadowBlur = 9;
  context.strokeStyle = capAtBottom ? "#79e8ff" : "#ffcf70";
  context.fillStyle = "rgb(8 10 24 / 92%)";
  context.lineWidth = 2.5;
  context.beginPath();
  context.roundRect(x + 12, y, PIPE_WIDTH - 24, height, 5);
  context.fill();
  context.stroke();
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(x + PIPE_WIDTH / 2, y);
  context.lineTo(x + PIPE_WIDTH / 2, y + height);
  context.stroke();

  context.shadowBlur = 0;
  context.fillStyle = capAtBottom ? "#79e8ff" : "#ffcf70";
  const firstNoteY = Math.ceil((y + 10) / 22) * 22;
  for (let noteY = firstNoteY; noteY < y + height - 10; noteY += 22) {
    context.beginPath();
    context.ellipse(
      x + PIPE_WIDTH / 2 + ((Math.round(noteY / 22) % 2) * 2 - 1) * 7,
      noteY,
      8,
      5,
      -0.25,
      0,
      Math.PI * 2,
    );
    context.fill();
  }

  context.fillStyle = "#090b18";
  context.strokeStyle = capAtBottom ? "#79e8ff" : "#ffcf70";
  context.lineWidth = 3;
  context.beginPath();
  context.roundRect(x, capY, PIPE_WIDTH, 28, 4);
  context.fill();
  context.stroke();
  context.globalAlpha = 0.74;
  context.lineWidth = 1;
  for (let line = 0; line < 3; line += 1) {
    const lineY = capY + 9 + line * 5;
    context.beginPath();
    context.moveTo(x + 7, lineY);
    context.lineTo(x + PIPE_WIDTH - 7, lineY);
    context.stroke();
  }
  context.restore();
}

function drawScorePlatform(
  context: CanvasRenderingContext2D,
  groundOffset: number,
  audioEnergy: number,
): void {
  context.save();
  context.fillStyle = "#070817";
  context.fillRect(0, GROUND_Y, VIEWPORT_WIDTH, VIEWPORT_HEIGHT - GROUND_Y);
  context.shadowColor = "#ffcf70";
  context.shadowBlur = 8 + audioEnergy * 8;
  context.strokeStyle = "#fff3cf";
  context.lineWidth = 3;
  context.beginPath();
  context.moveTo(0, GROUND_Y + 1);
  context.lineTo(VIEWPORT_WIDTH, GROUND_Y + 1);
  context.stroke();
  context.shadowBlur = 0;
  for (let line = 0; line < 5; line += 1) {
    const y = GROUND_Y + 17 + line * 10;
    context.strokeStyle = "rgb(121 232 255 / 38%)";
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(VIEWPORT_WIDTH, y);
    context.stroke();
  }
  context.strokeStyle = "rgb(255 207 112 / 42%)";
  for (let x = -48 - groundOffset; x < VIEWPORT_WIDTH + 48; x += 48) {
    context.beginPath();
    context.moveTo(x, GROUND_Y + 12);
    context.lineTo(x, VIEWPORT_HEIGHT);
    context.stroke();
  }
  context.restore();
}

function drawScoreCharacter(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  rotationDegrees = 0,
): void {
  const centerX = Math.round(x) + BIRD_WIDTH / 2;
  const centerY = Math.round(y) + BIRD_HEIGHT / 2;
  context.save();
  context.translate(centerX, centerY);
  context.rotate((rotationDegrees * Math.PI) / 180);
  context.shadowColor = "#ffcf70";
  context.shadowBlur = 16;
  drawScoreNote(context, 0, 3, 12, "#fff3cf", true);
  context.fillStyle = "#79e8ff";
  context.beginPath();
  context.ellipse(-2, 1, 5, 3, -0.28, 0, Math.PI * 2);
  context.fill();
  context.restore();
}

function drawCharacter(
  context: CanvasRenderingContext2D,
  state: GameState,
  theme: GameTheme,
): void {
  const rotationDegrees =
    state.phase === "game-over"
      ? 90
      : Math.min(90, Math.max(-25, state.bird.velocityY * 0.3));

  switch (theme) {
    case "grid":
      drawGridCharacter(context, state.bird.x, state.bird.y, rotationDegrees);
      break;
    case "neon":
      drawNeonCharacter(context, state.bird.x, state.bird.y, rotationDegrees);
      break;
    case "maze":
      drawMazeCharacter(context, state.bird.x, state.bird.y, rotationDegrees);
      break;
    case "score":
      drawScoreCharacter(context, state.bird.x, state.bird.y, rotationDegrees);
      break;
  }
}

function drawReadyCharacter(
  context: CanvasRenderingContext2D,
  renderTimeMs: number,
  theme: GameTheme,
): void {
  const bobOffset = Math.round(Math.sin(renderTimeMs / 260) * 8);

  switch (theme) {
    case "grid":
      drawGridCharacter(context, BIRD_START_X, BIRD_START_Y + bobOffset);
      break;
    case "neon":
      drawNeonCharacter(context, BIRD_START_X, BIRD_START_Y + bobOffset);
      break;
    case "maze":
      drawMazeCharacter(context, BIRD_START_X, BIRD_START_Y + bobOffset);
      break;
    case "score":
      drawScoreCharacter(context, BIRD_START_X, BIRD_START_Y + bobOffset);
      break;
  }
}

function drawReadyOverlay(
  context: CanvasRenderingContext2D,
  theme: GameTheme,
): void {
  const colors = getThemeColors(theme);
  const copy = getThemeCopy(theme);
  context.save();
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.lineJoin = "round";
  context.font = '1000 29px Impact, "Arial Black", sans-serif';
  context.lineWidth = 6;
  context.strokeStyle = colors.ink;
  context.fillStyle = colors.accent;
  context.strokeText(copy.ready, VIEWPORT_WIDTH / 2, 84);
  context.fillText(copy.ready, VIEWPORT_WIDTH / 2, 84);

  context.fillStyle = colors.panel;
  context.strokeStyle = colors.accent;
  context.lineWidth = 2;
  context.beginPath();
  context.roundRect(75, 125, 138, 55, 3);
  context.fill();
  context.stroke();

  context.fillStyle = colors.text;
  context.font = '800 12px ui-rounded, "Arial Rounded MT Bold", Arial, sans-serif';
  context.fillText(copy.start, VIEWPORT_WIDTH / 2, 146);
  context.fillStyle = colors.secondary;
  context.font = '700 9px ui-rounded, "Arial Rounded MT Bold", Arial, sans-serif';
  context.fillText(copy.subtitle, VIEWPORT_WIDTH / 2, 164);
  context.restore();
}

function drawRhythmHighway(
  context: CanvasRenderingContext2D,
  currentTimeSeconds: number,
  targets: readonly FlightRhythmTarget[],
  feedback: HitFeedback | null,
  theme: GameTheme,
  renderTimeMs: number,
): void {
  const colors = getThemeColors(theme);
  const strikeX = BIRD_START_X + BIRD_WIDTH + 9;
  const trackEndX = VIEWPORT_WIDTH - 9;
  const laneY = GROUND_Y - 34;
  const activeTarget = getNearestFlightRhythmTarget(
    currentTimeSeconds,
    targets,
  );
  const beatGlow = activeTarget
    ? Math.max(0, 1 - Math.abs(activeTarget.timeSeconds - currentTimeSeconds) / 0.18)
    : 0;

  context.save();
  context.globalCompositeOperation = "source-over";
  const laneGradient = context.createLinearGradient(strikeX, 0, trackEndX, 0);
  laneGradient.addColorStop(0, colors.panel);
  laneGradient.addColorStop(0.76, "rgb(3 8 24 / 72%)");
  laneGradient.addColorStop(1, "rgb(3 8 24 / 8%)");
  context.fillStyle = laneGradient;
  context.fillRect(strikeX - 12, laneY - 14, trackEndX - strikeX + 21, 28);

  context.strokeStyle = colors.secondary;
  context.globalAlpha = 0.55;
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(strikeX, laneY);
  context.lineTo(trackEndX, laneY);
  context.stroke();

  const nextTarget =
    targets.find((target) => target.timeSeconds >= currentTimeSeconds - 0.04) ??
    activeTarget;
  if (nextTarget !== null) {
    const targetX =
      strikeX +
      ((nextTarget.timeSeconds - currentTimeSeconds) /
        RHYTHM_LOOKAHEAD_SECONDS) *
        (trackEndX - strikeX);
    const gateX = Math.min(VIEWPORT_WIDTH - 6, Math.max(strikeX + 16, nextTarget.pipeX));
    context.save();
    context.globalAlpha = 0.34;
    context.setLineDash([4, 5]);
    context.strokeStyle = colors.accent;
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(targetX, laneY - 12);
    context.quadraticCurveTo(
      (targetX + gateX) / 2,
      nextTarget.gapCenterY + 22,
      gateX,
      nextTarget.gapCenterY,
    );
    context.stroke();
    context.setLineDash([]);
    context.globalAlpha = 0.11;
    context.fillStyle = colors.accent;
    context.beginPath();
    context.roundRect(gateX - 32, nextTarget.gapCenterY - 10, 40, 20, 4);
    context.fill();
    context.globalAlpha = 0.78;
    context.beginPath();
    context.moveTo(gateX - 24, nextTarget.gapCenterY);
    context.lineTo(gateX + 8, nextTarget.gapCenterY);
    context.stroke();
    context.fillStyle = colors.text;
    context.font = '900 7px ui-rounded, "Arial Rounded MT Bold", Arial, sans-serif';
    context.textAlign = "right";
    context.fillText("SAFE", gateX - 26, nextTarget.gapCenterY + 0.5);
    context.restore();
  }

  for (const target of targets) {
    const deltaSeconds = target.timeSeconds - currentTimeSeconds;
    const x =
      strikeX +
      (deltaSeconds / RHYTHM_LOOKAHEAD_SECONDS) * (trackEndX - strikeX);
    if (x < strikeX - 18 || x > trackEndX + 5) continue;

    const isPast = deltaSeconds < 0;
    const radius = 3.5 + target.strength * 4;
    context.save();
    context.translate(x, laneY);
    context.globalAlpha = isPast
      ? Math.max(0.12, 1 + deltaSeconds / 0.22)
      : 0.72 + target.strength * 0.28;
    context.shadowColor = target.type === "accent" ? colors.accent : colors.secondary;
    context.shadowBlur = 5 + target.strength * 9;
    if (theme === "score") {
      drawScoreNote(context, 0, 2, radius * 0.82, colors.accent, true);
      context.restore();
      continue;
    }
    context.fillStyle = colors.text;
    context.strokeStyle = colors.accent;
    context.lineWidth = 3;
    context.beginPath();
    context.moveTo(0, -radius - 2);
    context.lineTo(radius + 2, 0);
    context.lineTo(0, radius + 2);
    context.lineTo(-radius - 2, 0);
    context.closePath();
    context.fill();
    context.stroke();
    context.restore();
  }

  context.globalAlpha = 1;
  context.shadowColor = colors.accent;
  context.shadowBlur = 8 + beatGlow * 16;
  context.strokeStyle = colors.accent;
  context.lineWidth = 3;
  context.beginPath();
  context.arc(strikeX, laneY, 10 + beatGlow * 3, 0, Math.PI * 2);
  context.stroke();
  context.shadowBlur = 0;
  context.fillStyle = colors.text;
  context.font = '900 7px ui-rounded, "Arial Rounded MT Bold", Arial, sans-serif';
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(theme === "score" ? "PLAY" : "LIFT", strikeX, laneY + 0.5);

  if (feedback !== null) {
    const age = renderTimeMs - feedback.startedAtMs;
    if (age >= 0 && age < 680) {
      const feedbackColors: Record<RhythmJudgement, string> = {
        perfect: colors.accent,
        good: colors.secondary,
        miss: "#ff5a75",
      };
      context.globalAlpha = 1 - age / 680;
      context.fillStyle = feedbackColors[feedback.judgement];
      context.shadowColor = feedbackColors[feedback.judgement];
      context.shadowBlur = 12;
      context.font = '1000 12px Impact, "Arial Black", sans-serif';
      context.fillText(
        feedback.judgement.toUpperCase(),
        strikeX + 27,
        laneY - 19 - Math.min(7, age / 75),
      );
    }
  }
  context.restore();
}

function drawMusicDirectedScene(
  context: CanvasRenderingContext2D,
  moment: TrackMoment,
  theme: GameTheme,
  renderTimeMs: number,
  isExpanded: boolean,
): void {
  const colors = getThemeColors(theme);
  const isPeak = moment.section.type === "chorus" || moment.section.type === "drop";
  const sceneStrength = isExpanded ? 1 : 0.52;
  context.save();
  context.globalCompositeOperation = "screen";

  context.globalAlpha = (0.03 + moment.vocals * 0.13) * sceneStrength;
  context.strokeStyle = colors.accent;
  context.lineWidth = 3;
  for (let ribbon = 0; ribbon < 3; ribbon += 1) {
    context.beginPath();
    for (let x = 0; x <= VIEWPORT_WIDTH; x += 8) {
      const y =
        118 + ribbon * 72 +
        Math.sin(x / 28 + renderTimeMs / 420 + ribbon * 1.7) *
          (7 + moment.vocals * 13);
      if (x === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
    context.stroke();
  }

  context.globalAlpha = (0.035 + moment.intensity * 0.13) * sceneStrength;
  for (let column = 0; column < 24; column += 1) {
    const wave = 0.5 + Math.sin(column * 1.73 + renderTimeMs / 115) * 0.5;
    const bandEnergy =
      column % 3 === 0
        ? moment.bass
        : column % 3 === 1
          ? moment.snare
          : moment.vocals;
    const height = 18 + bandEnergy * (42 + wave * 48);
    context.fillStyle = column % 2 === 0 ? colors.accent : colors.secondary;
    context.fillRect(column * 13 - 5, GROUND_Y - height, 7, height);
  }

  if (isPeak) {
    context.translate(VIEWPORT_WIDTH / 2, VIEWPORT_HEIGHT / 2);
    context.rotate(renderTimeMs / 6500);
    context.globalAlpha = (0.025 + moment.climax * 0.075) * sceneStrength;
    const rayLength = VIEWPORT_HEIGHT * 0.75;
    for (let ray = 0; ray < 12; ray += 1) {
      context.rotate(Math.PI / 6);
      context.fillStyle = ray % 2 === 0 ? colors.accent : colors.secondary;
      context.beginPath();
      context.moveTo(-4, 0);
      context.lineTo(4, 0);
      context.lineTo(18, rayLength);
      context.lineTo(-18, rayLength);
      context.closePath();
      context.fill();
    }
  }

  if (moment.snare > 0.72) {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = (moment.snare - 0.72) * 0.22;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, VIEWPORT_WIDTH, VIEWPORT_HEIGHT);
  }
  context.restore();
}

function drawGame(
  context: CanvasRenderingContext2D,
  state: GameState,
  visuals: VisualTheme,
  groundOffset: number,
  best: number,
  renderTimeMs: number,
  rhythmTargets: readonly FlightRhythmTarget[],
  musicTimeSeconds: number | null,
  hitFeedback: HitFeedback | null,
  audioEnergy: number,
  musicMoment: TrackMoment | null,
  isExpanded: boolean,
): void {
  context.save();
  context.clearRect(0, 0, VIEWPORT_WIDTH, VIEWPORT_HEIGHT);
  switch (visuals.id) {
    case "grid":
      drawGridBackground(context, renderTimeMs, audioEnergy);
      break;
    case "neon":
      drawNeonBackground(context, renderTimeMs, audioEnergy);
      break;
    case "maze":
      drawMazeBackground(context, renderTimeMs, audioEnergy);
      break;
    case "score":
      drawScoreBackground(context, renderTimeMs, audioEnergy, musicMoment);
      break;
  }

  if (musicMoment !== null) {
    drawMusicDirectedScene(
      context,
      musicMoment,
      visuals.id,
      renderTimeMs,
      isExpanded,
    );
  }

  if (state.phase !== "ready") {
    for (const pipe of state.pipes) {
      const pipeX = Math.round(pipe.x);
      const gapTop = Math.round(pipe.gapTop);
      const gapBottom = Math.round(pipe.gapBottom);

      switch (visuals.id) {
        case "grid":
          drawGridGate(context, pipeX, gapTop - PIPE_HEIGHT, PIPE_HEIGHT, true);
          drawGridGate(context, pipeX, gapBottom, PIPE_HEIGHT, false);
          break;
        case "neon":
          drawNeonGate(context, pipeX, gapTop - PIPE_HEIGHT, PIPE_HEIGHT, true);
          drawNeonGate(context, pipeX, gapBottom, PIPE_HEIGHT, false);
          break;
        case "maze":
          drawMazeGate(context, pipeX, gapTop - PIPE_HEIGHT, PIPE_HEIGHT, true);
          drawMazeGate(context, pipeX, gapBottom, PIPE_HEIGHT, false);
          break;
        case "score":
          drawScoreGate(context, pipeX, gapTop - PIPE_HEIGHT, PIPE_HEIGHT, true);
          drawScoreGate(context, pipeX, gapBottom, PIPE_HEIGHT, false);
          break;
      }
    }
  }

  switch (visuals.id) {
    case "grid":
      drawGridPlatform(context, groundOffset, audioEnergy);
      break;
    case "neon":
      drawNeonPlatform(context, groundOffset, audioEnergy);
      break;
    case "maze":
      drawMazePlatform(context, groundOffset);
      break;
    case "score":
      drawScorePlatform(context, groundOffset, audioEnergy);
      break;
  }

  if (
    state.phase === "playing" &&
    musicTimeSeconds !== null &&
    rhythmTargets.length > 0
  ) {
    drawRhythmHighway(
      context,
      musicTimeSeconds,
      rhythmTargets,
      hitFeedback,
      visuals.id,
      renderTimeMs,
    );
  }

  if (state.phase === "ready") {
    drawReadyCharacter(context, renderTimeMs, visuals.id);
    drawReadyOverlay(context, visuals.id);
  } else {
    if (state.phase === "playing" || state.phase === "dying") {
      drawScore(context, state.score, 43, 34, VIEWPORT_WIDTH / 2, visuals.id);
    }

    drawCharacter(context, state, visuals.id);

    if (state.phase === "game-over") {
      drawGameOverPanel(context, state.score, best, visuals.id);
    }
  }

  context.restore();
}

export function BeatFlightGame() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const musicRef = useRef<HTMLAudioElement | null>(null);
  const musicInputRef = useRef<HTMLInputElement | null>(null);
  const musicButtonRef = useRef<HTMLButtonElement | null>(null);
  const playfieldRef = useRef<HTMLButtonElement | null>(null);
  const playerRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const engineRef = useRef<BeatFlightEngine | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const localAnalyserRef = useRef<AnalyserNode | null>(null);
  const analyserDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const musicGainRef = useRef<GainNode | null>(null);
  const mediaSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const liveMediaSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const liveStartedAtRef = useRef(0);
  const liveAudioTrackerRef = useRef(new LiveAudioTracker());
  const liveAudioFrameRef = useRef<LiveAudioFrame | null>(null);
  const livePlaybackStateRef = useRef<LiveAudioFrame["playbackState"]>("listening");
  const liveGenerationRef = useRef(0);
  const liveSignalConfirmedRef = useRef(false);
  const audioModeRef = useRef<AudioMode>("none");
  const localTrackAnalysisRef = useRef<TrackAnalysis | null>(null);
  const localBpmRef = useRef(DEFAULT_BPM);
  const localBeatOffsetRef = useRef(0);
  const localRhythmPulsesRef = useRef<readonly MusicalPulse[]>([]);
  const visualsRef = useRef<VisualTheme>(DEFAULT_VISUALS);
  const groundOffsetRef = useRef(0);
  const bestScoreRef = useRef(0);
  const soundEnabledRef = useRef(true);
  const gameOverAtRef = useRef(0);
  const lastEnginePhaseRef = useRef<GameState["phase"]>("ready");
  const lastDirectActionAtRef = useRef(0);
  const musicUrlRef = useRef<string | null>(null);
  const bpmRef = useRef(DEFAULT_BPM);
  const beatOffsetRef = useRef(0);
  const rhythmPulsesRef = useRef<readonly MusicalPulse[]>([]);
  const trackAnalysisRef = useRef<TrackAnalysis | null>(null);
  const rhythmComboRef = useRef(0);
  const rhythmPointsRef = useRef(0);
  const hitFeedbackRef = useRef<HitFeedback | null>(null);
  const courseRhythmPlanRef = useRef<readonly FlightRhythmTarget[]>([]);
  const flightRhythmTargetsRef = useRef<readonly FlightRhythmTarget[]>([]);
  const lastBeatRef = useRef(-1);
  const lastDirectorHudAtRef = useRef(0);

  if (engineRef.current === null) {
    engineRef.current = createGameEngine();
  }

  const [isExpanded, setIsExpanded] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [gameTheme, setGameTheme] = useState<GameTheme>("grid");
  const [isTrackPlaying, setIsTrackPlaying] = useState(false);
  const [audioMode, setAudioMode] = useState<AudioMode>("none");
  const [syncMenuOpen, setSyncMenuOpen] = useState(false);
  const [syncStatus, setSyncStatus] = useState<
    "idle" | "requesting" | "live" | "error"
  >("idle");
  const [computerAudioAvailable, setComputerAudioAvailable] = useState(false);
  const [audioCaptureChecked, setAudioCaptureChecked] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [liveSourceLabel, setLiveSourceLabel] = useState("Computer audio");
  const [livePlaybackState, setLivePlaybackState] = useState<
    LiveAudioFrame["playbackState"]
  >("listening");
  const [trackName, setTrackName] = useState<string | null>(null);
  const [trackUrl, setTrackUrl] = useState<string | null>(null);
  const [bpm, setBpm] = useState(DEFAULT_BPM);
  const [directorHud, setDirectorHud] = useState<DirectorHud>({
    bpm: DEFAULT_BPM,
    difficulty: 0,
    section: "Preflight",
    state: "flow",
  });
  const [analysisStatus, setAnalysisStatus] = useState<
    "idle" | "analyzing" | "ready" | "error"
  >("idle");
  const [rhythmHud, setRhythmHud] = useState<RhythmHud>({
    beat: 0,
    combo: 0,
    cue: "beat",
    judgement: "ready",
    points: 0,
  });
  const [announcement, setAnnouncement] = useState(
    "Ready. Tap, click, or press Space to start.",
  );
  const [hud, setHud] = useState<HudState>({
    phase: "ready",
    score: 0,
    best: 0,
  });

  const updateBestScore = useCallback((score: number) => {
    const best = Math.max(bestScoreRef.current, score);
    bestScoreRef.current = best;

    try {
      window.localStorage.setItem(BEST_SCORE_KEY, String(best));
    } catch {
      // Local storage is optional; the current-session best still works.
    }

    return best;
  }, []);

  useEffect(() => {
    const detectionFrame = window.requestAnimationFrame(() => {
      setComputerAudioAvailable(
        shouldOfferComputerAudioCapture(
          navigator.userAgent,
          typeof navigator.mediaDevices?.getDisplayMedia === "function",
        ),
      );
      setAudioCaptureChecked(true);
    });
    return () => window.cancelAnimationFrame(detectionFrame);
  }, []);

  const getActiveAudioTime = useCallback((): number | null => {
    if (
      audioModeRef.current === "live-system" ||
      audioModeRef.current === "live-microphone"
    ) {
      const context = audioContextRef.current;
      return context === null
        ? null
        : Math.max(0, context.currentTime - liveStartedAtRef.current);
    }

    const music = musicRef.current;
    return audioModeRef.current === "local" && music !== null && !music.paused
      ? music.currentTime
      : null;
  }, []);

  const stopLiveSync = useCallback(() => {
    const stream = liveStreamRef.current;
    const wasLive =
      audioModeRef.current === "live-system" ||
      audioModeRef.current === "live-microphone";
    liveStreamRef.current = null;
    for (const track of stream?.getTracks() ?? []) track.stop();
    liveMediaSourceRef.current?.disconnect();
    liveMediaSourceRef.current = null;
    liveAudioTrackerRef.current.reset();
    liveAudioFrameRef.current = null;
    livePlaybackStateRef.current = "listening";
    liveGenerationRef.current = 0;
    liveSignalConfirmedRef.current = false;
    analyserDataRef.current = null;
    analyserRef.current = localAnalyserRef.current;
    setIsTrackPlaying(false);
    setSyncStatus("idle");
    setSyncMessage(null);
    setSyncMenuOpen(false);
    setLivePlaybackState("listening");
    courseRhythmPlanRef.current = [];
    flightRhythmTargetsRef.current = [];

    if (trackName && localTrackAnalysisRef.current !== null) {
      audioModeRef.current = "local";
      setAudioMode("local");
      trackAnalysisRef.current = localTrackAnalysisRef.current;
      bpmRef.current = localBpmRef.current;
      beatOffsetRef.current = localBeatOffsetRef.current;
      rhythmPulsesRef.current = localRhythmPulsesRef.current;
      setBpm(Math.round(localBpmRef.current));
      setAnalysisStatus("ready");
    } else {
      audioModeRef.current = trackName ? "local" : "none";
      setAudioMode(trackName ? "local" : "none");
      trackAnalysisRef.current = null;
      rhythmPulsesRef.current = [];
      setAnalysisStatus(trackName ? "error" : "idle");
    }

    if (wasLive) {
      setAnnouncement(
        trackName
          ? "Live sync stopped. Your local song is still ready."
          : "Live sync stopped.",
      );
    }
  }, [trackName]);

  const startLiveSync = useCallback(async (kind: LiveSyncKind) => {
    if (syncStatus === "requesting") return;

    setSyncMenuOpen(false);
    setSyncStatus("requesting");
    setSyncMessage("Waiting for the browser to return an audio stream…");
    musicRef.current?.pause();

    try {
      const mediaDevices = navigator.mediaDevices;
      if (mediaDevices === undefined) {
        throw new Error("Live audio capture is unavailable in this browser.");
      }

      let stream: MediaStream;
      if (kind === "system") {
        if (!computerAudioAvailable) {
          throw new Error(
            "Computer audio is not supported by this browser. Use Microphone or a local audio file.",
          );
        }
        if (typeof mediaDevices.getDisplayMedia !== "function") {
          throw new Error("Computer audio sharing is unavailable in this browser.");
        }
        stream = await mediaDevices.getDisplayMedia({
          audio: true,
          video: true,
        });
        if (stream.getAudioTracks().length === 0) {
          for (const track of stream.getTracks()) track.stop();
          throw new Error(
            "That window was shared without audio. Native music-app windows often provide video only. Try Microphone, or play the music in a browser tab and share that tab with Share audio enabled.",
          );
        }
      } else {
        if (typeof mediaDevices.getUserMedia !== "function") {
          throw new Error("Microphone capture is unavailable in this browser.");
        }
        stream = await mediaDevices.getUserMedia({
          audio: {
            autoGainControl: false,
            echoCancellation: false,
            noiseSuppression: false,
          },
          video: false,
        });
      }

      const previousStream = liveStreamRef.current;
      for (const track of previousStream?.getTracks() ?? []) track.stop();
      liveMediaSourceRef.current?.disconnect();

      const audioContext =
        audioContextRef.current ?? new AudioContext({ latencyHint: "interactive" });
      audioContextRef.current = audioContext;
      if (audioContext.state === "suspended") await audioContext.resume();

      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.64;
      source.connect(analyser);

      liveStreamRef.current = stream;
      liveMediaSourceRef.current = source;
      analyserRef.current = analyser;
      analyserDataRef.current = null;
      liveStartedAtRef.current = audioContext.currentTime;
      liveAudioTrackerRef.current.reset();
      liveAudioFrameRef.current = null;
      livePlaybackStateRef.current = "listening";
      liveGenerationRef.current = 0;
      liveSignalConfirmedRef.current = false;
      courseRhythmPlanRef.current = [];
      flightRhythmTargetsRef.current = [];
      audioModeRef.current = kind === "system" ? "live-system" : "live-microphone";
      setAudioMode(audioModeRef.current);
      setLiveSourceLabel(kind === "system" ? "Computer audio" : "Microphone");
      setSyncStatus("live");
      setSyncMessage(
        kind === "system"
          ? "Connected. Start playback in the shared source while Beat Flight listens for sound."
          : "Microphone connected. Play the music through your speakers while Beat Flight listens.",
      );
      setIsTrackPlaying(true);
      setLivePlaybackState("listening");
      setAnalysisStatus("ready");
      trackAnalysisRef.current = null;
      rhythmPulsesRef.current = [];
      beatOffsetRef.current = 0;
      bpmRef.current = DEFAULT_BPM;
      setBpm(DEFAULT_BPM);
      setDirectorHud({
        bpm: DEFAULT_BPM,
        difficulty: 0,
        section: "Listening",
        state: "flow",
      });
      setAnnouncement(
        `${kind === "system" ? "Computer audio" : "Microphone"} sync is live. Beat Flight analyzes the stream on this device and does not record it.`,
      );

      const handleEnded = () => {
        if (liveStreamRef.current === stream) stopLiveSync();
      };
      for (const track of stream.getTracks()) {
        track.addEventListener("ended", handleEnded, { once: true });
      }
      window.requestAnimationFrame(() => {
        playfieldRef.current?.focus({ preventScroll: true });
      });
    } catch (error) {
      setSyncStatus("error");
      setIsTrackPlaying(false);
      const message =
        error instanceof DOMException && error.name === "NotAllowedError"
          ? "Live sync permission was not granted."
          : error instanceof Error
            ? error.message
            : "Live sync could not start.";
      setAnnouncement(message);
      setSyncMessage(message);
      setSyncMenuOpen(true);
    }
  }, [computerAudioAvailable, stopLiveSync, syncStatus]);

  const startMusicForRun = useCallback(() => {
    const music = musicRef.current;
    const isLive =
      audioModeRef.current === "live-system" ||
      audioModeRef.current === "live-microphone";
    if (!isLive && (music === null || !trackName)) return;

    if (!isLive && music !== null) music.currentTime = 0;
    if (audioContextRef.current?.state === "suspended") {
      void audioContextRef.current.resume();
    }
    if (musicGainRef.current !== null) {
      musicGainRef.current.gain.value = soundEnabledRef.current ? 0.82 : 0;
    }
    lastBeatRef.current = -1;
    rhythmComboRef.current = 0;
    rhythmPointsRef.current = 0;
    hitFeedbackRef.current = null;
    courseRhythmPlanRef.current = [];
    flightRhythmTargetsRef.current = [];
    setRhythmHud({
      beat: 0,
      combo: 0,
      cue: "beat",
      judgement: "ready",
      points: 0,
    });
    if (!isLive && music !== null) {
      void music.play().catch(() => {
        setAnnouncement("Music is ready. Tap the game once more to start playback.");
      });
    }
  }, [trackName]);

  const judgeCurrentFlap = useCallback((): JudgedFlap | null => {
    if (livePlaybackStateRef.current === "paused") return null;
    const audioTime = getActiveAudioTime();
    if (audioTime === null) return null;

    const beat = getBeatState(
      audioTime,
      bpmRef.current,
      beatOffsetRef.current,
      rhythmPulsesRef.current,
      trackAnalysisRef.current?.tempoMap ?? [],
    );
    const courseTarget = getNearestFlightRhythmTarget(
      audioTime,
      flightRhythmTargetsRef.current,
    );
    const beatJudgement = judgeRhythmAction(beat);
    const courseJudgement =
      courseTarget === null
        ? "miss"
        : judgeCourseRhythmAction(
            audioTime,
            flightRhythmTargetsRef.current,
          );
    const judgement =
      beatJudgement === "perfect" || courseJudgement === "perfect"
        ? "perfect"
        : beatJudgement === "good" || courseJudgement === "good"
          ? "good"
          : "miss";
    const combo =
      judgement === "perfect" || judgement === "good"
        ? rhythmComboRef.current + 1
        : 0;
    const basePoints =
      judgement === "perfect" ? 100 : judgement === "good" ? 60 : 0;
    const points =
      rhythmPointsRef.current +
      Math.round(basePoints * (1 + Math.min(20, Math.max(0, combo - 1)) * 0.05));
    rhythmComboRef.current = combo;
    rhythmPointsRef.current = points;
    hitFeedbackRef.current = {
      judgement,
      startedAtMs: performance.now(),
    };
    setRhythmHud({
      beat: beat.beatIndex + 1,
      combo,
      cue:
        judgement === "miss"
          ? "resync"
          : beat.pulseType === "accent"
            ? "accent"
            : "beat",
      judgement,
      points,
    });
    return { judgement };
  }, [getActiveAudioTime]);

  const primaryAction = useCallback(() => {
    if (engineRef.current === null) {
      return;
    }

    if (
      (audioModeRef.current === "live-system" ||
        audioModeRef.current === "live-microphone") &&
      livePlaybackStateRef.current === "paused"
    ) {
      setAnnouncement("Live source is paused. Resume its audio to continue the run.");
      return;
    }

    if (audioMode === "none") {
      setAnnouncement("Choose a song or start Live Sync before playing Beat Flight.");
      musicButtonRef.current?.focus({ preventScroll: true });
      return;
    }

    if (analysisStatus !== "ready") {
      setAnnouncement(
        analysisStatus === "analyzing"
          ? "The song map is still being built. Wait for preflight to finish."
          : "This track could not be mapped. Choose another audio file.",
      );
      return;
    }

    const engine = engineRef.current;
    const currentState = engine.getState();

    if (currentState.phase === "dying") {
      return;
    }

    if (currentState.phase === "game-over") {
      if (performance.now() - gameOverAtRef.current < GAME_OVER_INPUT_LOCK_MS) {
        return;
      }

      engine.reset();
      visualsRef.current = chooseVisualTheme(visualsRef.current.id);
      groundOffsetRef.current = 0;
      const nextState = engine.flap();
      startMusicForRun();
      lastEnginePhaseRef.current = nextState.phase;
      setHud({
        phase: nextState.phase,
        score: nextState.score,
        best: bestScoreRef.current,
      });
      setAnnouncement("New game started.");
      return;
    }

    if (currentState.phase === "ready") {
      startMusicForRun();
    } else {
      judgeCurrentFlap();
    }
    const nextState = engine.flap();
    lastEnginePhaseRef.current = nextState.phase;
    setHud((currentHud) => ({
      ...currentHud,
      phase: nextState.phase,
      score: nextState.score,
    }));
    if (currentState.phase === "ready") {
      setAnnouncement("Game started.");
    }
  }, [analysisStatus, audioMode, judgeCurrentFlap, startMusicForRun]);

  const exitExpanded = useCallback(() => {
    setIsExpanded(false);
  }, []);

  useEffect(() => {
    const storageFrame = window.requestAnimationFrame(() => {
      try {
        const storedBest = Number.parseInt(
          window.localStorage.getItem(BEST_SCORE_KEY) ?? "0",
          10,
        );
        const best = Number.isFinite(storedBest) ? Math.max(0, storedBest) : 0;
        bestScoreRef.current = best;
        setHud((currentHud) => ({ ...currentHud, best }));

        const storedSound = window.localStorage.getItem(SOUND_KEY);
        const enabled = storedSound !== "false";
        soundEnabledRef.current = enabled;
        setSoundEnabled(enabled);

        const storedTheme = window.localStorage.getItem(THEME_KEY);
        const nextTheme: GameTheme = [
          "grid",
          "neon",
          "maze",
          "score",
        ].includes(storedTheme ?? "")
          ? (storedTheme as GameTheme)
          : "grid";
        visualsRef.current = chooseVisualTheme(nextTheme);
        setGameTheme(nextTheme);
      } catch {
        // Privacy modes can disable storage; default values remain usable.
      }
    });

    return () => {
      window.cancelAnimationFrame(storageFrame);

      for (const track of liveStreamRef.current?.getTracks() ?? []) track.stop();
      liveStreamRef.current = null;
      liveMediaSourceRef.current?.disconnect();
      liveMediaSourceRef.current = null;

      if (audioContextRef.current !== null) {
        void audioContextRef.current.close();
        audioContextRef.current = null;
      }
      analyserRef.current = null;
      localAnalyserRef.current = null;
      analyserDataRef.current = null;
      musicGainRef.current = null;
      mediaSourceRef.current = null;
      if (musicUrlRef.current !== null) {
        URL.revokeObjectURL(musicUrlRef.current);
        musicUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    const engine = engineRef.current;

    if (canvas === null || context == null || engine === null) {
      return;
    }

    let animationFrame = 0;
    let lastTime = performance.now();
    let paused = document.hidden;

    const handleVisibilityChange = () => {
      paused = document.hidden;
      lastTime = performance.now();

      if (paused) {
        if (audioContextRef.current?.state === "running") {
          void audioContextRef.current.suspend();
        }
        musicRef.current?.pause();
      }
    };

    const renderFrame = (now: number) => {
      const deltaMs = now - lastTime;
      lastTime = now;
      const currentAudioMode = audioModeRef.current;
      const isLive =
        currentAudioMode === "live-system" ||
        currentAudioMode === "live-microphone";
      const audioTime = getActiveAudioTime();
      const analysis = trackAnalysisRef.current;
      let audioEnergy = 0;
      let liveFrame: LiveAudioFrame | null = null;
      const analyser = analyserRef.current;
      let analyserData = analyserDataRef.current;
      if (analyser !== null && audioTime !== null) {
        if (analyserData === null || analyserData.length !== analyser.frequencyBinCount) {
          analyserData = new Uint8Array(analyser.frequencyBinCount);
          analyserDataRef.current = analyserData;
        }
        analyser.getByteFrequencyData(analyserData);
        const sampleCount = Math.min(24, analyserData.length);
        let sampleTotal = 0;
        for (let index = 0; index < sampleCount; index += 1) {
          sampleTotal += analyserData[index];
        }
        audioEnergy = sampleCount > 0 ? sampleTotal / sampleCount / 255 : 0;

        if (isLive && audioContextRef.current !== null) {
          liveFrame = liveAudioTrackerRef.current.update(
            audioTime,
            analyserData,
            audioContextRef.current.sampleRate,
            analyser.fftSize,
          );
          liveAudioFrameRef.current = liveFrame;
          bpmRef.current = liveFrame.bpm;
          beatOffsetRef.current = liveFrame.beatAnchorSeconds;
          rhythmPulsesRef.current = liveFrame.pulses;

          if (!liveSignalConfirmedRef.current && liveFrame.pulses.length > 0) {
            liveSignalConfirmedRef.current = true;
            setSyncMessage(null);
          }

          if (liveFrame.generation !== liveGenerationRef.current) {
            liveGenerationRef.current = liveFrame.generation;
            lastBeatRef.current = -1;
            rhythmComboRef.current = 0;
            hitFeedbackRef.current = null;
            courseRhythmPlanRef.current = [];
            flightRhythmTargetsRef.current = [];
            setRhythmHud((current) => ({
              ...current,
              beat: 0,
              combo: 0,
              cue: "resync",
              judgement: "ready",
            }));
          }

          if (liveFrame.playbackState !== livePlaybackStateRef.current) {
            const previousPlaybackState = livePlaybackStateRef.current;
            livePlaybackStateRef.current = liveFrame.playbackState;
            setLivePlaybackState(liveFrame.playbackState);
            setIsTrackPlaying(liveFrame.playbackState !== "paused");
            if (liveFrame.playbackState === "paused") {
              setAnnouncement(
                "Live source paused. The run is frozen until audio returns.",
              );
              setSyncMessage(
                audioModeRef.current === "live-system"
                  ? "No sound is reaching Beat Flight. Start playback in the shared source. If it is already playing, stop Sync and use Microphone or share an audio-enabled browser tab."
                  : "No sound is reaching Beat Flight. Start playback near the microphone or check its browser permission.",
              );
            } else if (previousPlaybackState === "paused") {
              setAnnouncement(
                "Live audio resumed. Rebuilding the beat before continuing.",
              );
              setSyncMessage("Audio returned. Rebuilding the live beat…");
            } else if (previousPlaybackState === "resyncing") {
              setSyncMessage(null);
            }
          }
        }
      }
      const liveInputPaused = isLive && liveFrame?.playbackState === "paused";
      const rhythmAudioTime = liveInputPaused ? null : audioTime;
      const musicMoment =
        isLive && liveFrame !== null && !liveInputPaused
          ? createLiveTrackMoment(liveFrame)
          : audioTime !== null && analysis !== null
            ? getTrackMomentAt(analysis, audioTime)
            : null;
      const directedTuning =
        musicMoment !== null
          ? getDirectedGameTuning(
              musicMoment,
              engine.getState().score,
              analysis?.durationSeconds ?? Math.max(90, (audioTime ?? 0) + 90),
            )
          : null;

      if (musicMoment !== null && directedTuning !== null) {
        const player = playerRef.current;
        player?.style.setProperty("--music-intensity", musicMoment.climax.toFixed(3));
        player?.style.setProperty("--music-bass", musicMoment.bass.toFixed(3));
        player?.style.setProperty("--music-snare", musicMoment.snare.toFixed(3));
        player?.style.setProperty("--music-vocals", musicMoment.vocals.toFixed(3));
        player?.style.setProperty("--music-brightness", musicMoment.brightness.toFixed(3));
        if (player) player.dataset.musicSection = musicMoment.section.type;
        if (now - lastDirectorHudAtRef.current >= 250) {
          lastDirectorHudAtRef.current = now;
          setBpm(Math.round(musicMoment.bpm));
          setDirectorHud({
            bpm: Math.round(musicMoment.bpm),
            difficulty: directedTuning.difficulty,
            section: isLive
              ? liveFrame?.playbackState === "resyncing"
                ? "Re-syncing"
                : "Live input"
              : musicMoment.section.type,
            state: directedTuning.surprise
              ? "surprise"
              : directedTuning.recovery
                ? "recovery"
                : "flow",
          });
        }
      } else {
        const player = playerRef.current;
        player?.style.setProperty("--music-intensity", "0");
        player?.style.setProperty("--music-bass", "0");
        player?.style.setProperty("--music-snare", "0");
        player?.style.setProperty("--music-vocals", "0");
        player?.style.setProperty("--music-brightness", "0");
        player?.style.setProperty("--music-beat", "0");
        if (player) delete player.dataset.musicSection;
      }

      if (!paused && !liveInputPaused) {
        if (directedTuning !== null && engine.getState().phase === "playing") {
          engine.setTuning(directedTuning);
        }
        const previousPhase = lastEnginePhaseRef.current;
        const result = engine.step(deltaMs);

        if (
          result.state.phase === "ready" ||
          result.state.phase === "playing"
        ) {
          groundOffsetRef.current =
            (groundOffsetRef.current +
              (result.state.tuning.pipeSpeed * result.deltaMs) / 1000) %
            BASE_LOOP_WIDTH;
        }

        for (const event of result.events) {
          if (event.type === "score") {
            setHud((currentHud) => ({
              ...currentHud,
              score: event.score,
            }));
            setAnnouncement(`Score ${event.score}.`);
          } else {
            if (result.state.phase === "dying") {
              setHud((currentHud) => ({
                ...currentHud,
                phase: "dying",
                score: result.state.score,
              }));
              setAnnouncement("Collision. The craft is falling.");
            }

          }
        }

        if (
          result.state.phase === "game-over" &&
          previousPhase !== "game-over"
        ) {
          if (!isLive) musicRef.current?.pause();
          const best = updateBestScore(result.state.score);
          gameOverAtRef.current = performance.now();
          setHud({
            phase: "game-over",
            score: result.state.score,
            best,
          });
          setAnnouncement(
            `Game over. Score ${result.state.score}. Best ${best}. Tap to retry.`,
          );
        }

        lastEnginePhaseRef.current = result.state.phase;
      }

      const rhythmBeat =
        rhythmAudioTime !== null
          ? getBeatState(
              rhythmAudioTime,
              bpmRef.current,
              beatOffsetRef.current,
              rhythmPulsesRef.current,
              analysis?.tempoMap ?? [],
            )
          : null;
      const rawRhythmTargets =
        rhythmAudioTime !== null
          ? getUpcomingRhythmTargets(
              rhythmAudioTime,
              bpmRef.current,
              beatOffsetRef.current,
              isLive ? [] : rhythmPulsesRef.current,
              analysis?.tempoMap ?? [],
              RHYTHM_LOOKAHEAD_SECONDS,
            )
          : [];
      const gameState = engine.getState();
      const flightRhythmCandidates = addRhythmSubdivisions(rawRhythmTargets);
      const proposedRhythmTargets =
        rhythmAudioTime !== null && flightRhythmCandidates.length > 0
          ? correlateRhythmTargetsToCourse(
              rhythmAudioTime,
              flightRhythmCandidates,
              {
                birdCenterX: gameState.bird.x + BIRD_WIDTH / 2,
                birdCenterY: gameState.bird.y + BIRD_HEIGHT / 2,
                velocityY: gameState.bird.velocityY,
                pipeSpeed: gameState.tuning.pipeSpeed,
                groundY: GROUND_Y,
                gravity: GRAVITY,
                flapVelocity: FLAP_VELOCITY,
                obstacles: gameState.pipes.map((pipe) => ({
                  id: pipe.id,
                  x: pipe.x + PIPE_WIDTH / 2,
                  gapCenterY: (pipe.gapTop + pipe.gapBottom) / 2,
                })),
              },
              courseRhythmPlanRef.current,
            )
          : [];
      const courseRhythmTargets = stabilizeFlightRhythmTargets(
        courseRhythmPlanRef.current,
        proposedRhythmTargets,
        rhythmAudioTime ?? 0,
      );
      courseRhythmPlanRef.current = courseRhythmTargets;
      const committedRhythmTargets = stabilizeVisibleLiftTargets(
        flightRhythmTargetsRef.current,
        courseRhythmTargets,
        rhythmAudioTime ?? 0,
      );
      const pipesById = new Map(
        gameState.pipes.map((pipe) => [pipe.id, pipe]),
      );
      flightRhythmTargetsRef.current = committedRhythmTargets.map((target) => {
        const pipe = pipesById.get(target.pipeId);
        return pipe === undefined
          ? target
          : {
              ...target,
              pipeX: pipe.x + PIPE_WIDTH / 2,
              gapCenterY: (pipe.gapTop + pipe.gapBottom) / 2,
            };
      });
      const rhythmTargets = flightRhythmTargetsRef.current;

      playerRef.current?.style.setProperty(
        "--music-beat",
        rhythmBeat === null
          ? "0"
          : Math.max(0, 1 - rhythmBeat.distanceSeconds / 0.18).toFixed(3),
      );

      if (audioEnergy === 0 && rhythmBeat !== null) {
        audioEnergy = 1 - Math.min(rhythmBeat.phase, 1 - rhythmBeat.phase) * 2;
      }

      if (rhythmBeat !== null && rhythmBeat.pulseId !== lastBeatRef.current) {
        lastBeatRef.current = rhythmBeat.pulseId;
        setRhythmHud((current) => ({
          ...current,
          beat: rhythmBeat.beatIndex + 1,
          cue: rhythmBeat.pulseType === "accent" ? "accent" : "beat",
        }));
      }

      if (
        hitFeedbackRef.current !== null &&
        now - hitFeedbackRef.current.startedAtMs >= 680
      ) {
        hitFeedbackRef.current = null;
      }

      drawGame(
        context,
        engine.getState(),
        visualsRef.current,
        groundOffsetRef.current,
        bestScoreRef.current,
        now,
        rhythmTargets,
        rhythmAudioTime,
        hitFeedbackRef.current,
        audioEnergy,
        musicMoment,
        isExpanded,
      );
      animationFrame = window.requestAnimationFrame(renderFrame);
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    animationFrame = window.requestAnimationFrame(renderFrame);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.cancelAnimationFrame(animationFrame);
    };
  }, [audioMode, getActiveAudioTime, isExpanded, trackName, updateBestScore]);

  useEffect(() => {
    const isEditableTarget = (target: EventTarget | null) => {
      const element = target instanceof HTMLElement ? target : null;
      return (
        element?.isContentEditable === true ||
        element instanceof HTMLInputElement ||
        element instanceof HTMLTextAreaElement ||
        element instanceof HTMLSelectElement
      );
    };

    const handleWindowKeyDown = (event: KeyboardEvent) => {
      if (event.code === "Escape" && isExpanded) {
        event.preventDefault();
        exitExpanded();
        return;
      }

      if (
        event.defaultPrevented ||
        !["Space", "ArrowUp", "KeyW"].includes(event.code)
      ) {
        return;
      }

      const target = event.target instanceof HTMLElement ? event.target : null;
      if (isEditableTarget(target)) {
        return;
      }

      if (target?.closest(".game-playfield")) {
        return;
      }

      if (event.code === "Space" && audioMode === "none") {
        if (target?.closest(".rhythm-source-button")) return;

        event.preventDefault();
        if (!event.repeat) primaryAction();
        return;
      }

      event.preventDefault();
      if (event.repeat) return;
      lastDirectActionAtRef.current = performance.now();
      primaryAction();
    };

    const handleWindowKeyUp = (event: KeyboardEvent) => {
      if (event.code !== "Space" || isEditableTarget(event.target)) {
        return;
      }

      const target = event.target instanceof HTMLElement ? event.target : null;
      if (
        target?.closest(".game-playfield") ||
        (audioMode === "none" && target?.closest(".rhythm-source-button"))
      ) {
        return;
      }

      event.preventDefault();
    };

    window.addEventListener("keydown", handleWindowKeyDown, true);
    window.addEventListener("keyup", handleWindowKeyUp, true);
    return () => {
      window.removeEventListener("keydown", handleWindowKeyDown, true);
      window.removeEventListener("keyup", handleWindowKeyUp, true);
    };
  }, [audioMode, exitExpanded, isExpanded, primaryAction]);

  useEffect(() => {
    if (!isExpanded) {
      return;
    }

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const body = document.body;
    const root = document.documentElement;
    const scrollY = window.scrollY;
    const scrollbarWidth = window.innerWidth - root.clientWidth;
    const previousBodyStyles = {
      left: body.style.left,
      overflow: body.style.overflow,
      paddingRight: body.style.paddingRight,
      position: body.style.position,
      right: body.style.right,
      top: body.style.top,
      width: body.style.width,
    };
    const previousRootOverflow = root.style.overflow;

    body.style.position = "fixed";
    body.style.top = `-${scrollY}px`;
    body.style.left = "0";
    body.style.right = "0";
    body.style.width = "100%";
    body.style.overflow = "hidden";
    if (scrollbarWidth > 0) {
      body.style.paddingRight = `${scrollbarWidth}px`;
    }
    root.style.overflow = "hidden";

    const focusFrame = window.requestAnimationFrame(() => {
      playfieldRef.current?.focus({ preventScroll: true });
    });

    return () => {
      window.cancelAnimationFrame(focusFrame);
      Object.assign(body.style, previousBodyStyles);
      root.style.overflow = previousRootOverflow;
      window.scrollTo(0, scrollY);

      const previousFocus = previousFocusRef.current;
      if (previousFocus?.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [isExpanded]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) {
      return;
    }

    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    lastDirectActionAtRef.current = performance.now();
    primaryAction();
  };

  const handlePlayfieldClick = (
    event: React.MouseEvent<HTMLButtonElement>,
  ) => {
    if (
      event.detail === 0 &&
      performance.now() - lastDirectActionAtRef.current > 250
    ) {
      primaryAction();
    }
  };

  const handlePlayfieldKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
  ) => {
    if (!["Space", "ArrowUp", "KeyW"].includes(event.code)) {
      return;
    }

    event.preventDefault();

    if (event.repeat) {
      return;
    }

    lastDirectActionAtRef.current = performance.now();
    primaryAction();
  };

  const handleDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!isExpanded || event.key !== "Tab" || playerRef.current === null) {
      return;
    }

    const focusable = Array.from(
      playerRef.current.querySelectorAll<HTMLElement>(
        "button:not([disabled]), [href], [tabindex]:not([tabindex='-1'])",
      ),
    ).filter((element) => element.getClientRects().length > 0);

    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const toggleSound = useCallback(() => {
    const nextEnabled = !soundEnabledRef.current;
    soundEnabledRef.current = nextEnabled;
    setSoundEnabled(nextEnabled);

    try {
      window.localStorage.setItem(SOUND_KEY, String(nextEnabled));
    } catch {
      // The toggle remains effective for the current session.
    }

    if (musicGainRef.current !== null) {
      musicGainRef.current.gain.setTargetAtTime(
        nextEnabled ? 0.82 : 0,
        musicGainRef.current.context.currentTime,
        0.025,
      );
    }
    if (musicRef.current !== null) {
      musicRef.current.muted = !nextEnabled && mediaSourceRef.current === null;
    }
    if (nextEnabled && audioContextRef.current?.state === "suspended") {
      void audioContextRef.current.resume();
    }
  }, []);

  const selectTheme = useCallback((nextTheme: GameTheme) => {
    if (nextTheme === gameTheme) return;

    visualsRef.current = chooseVisualTheme(nextTheme);
    setGameTheme(nextTheme);
    try {
      window.localStorage.setItem(THEME_KEY, nextTheme);
    } catch {
      // The theme remains active for the current session.
    }
    setAnnouncement(`${getThemeCopy(nextTheme).ready} theme selected.`);
  }, [gameTheme]);

  const executeCommand = useCallback((command: BeatFlightCommandId) => {
    switch (command) {
      case "grid":
      case "neon":
      case "maze":
      case "score":
        selectTheme(command);
        break;
      case "song":
        musicInputRef.current?.click();
        break;
      case "sync":
        if (
          audioModeRef.current === "live-system" ||
          audioModeRef.current === "live-microphone"
        ) {
          stopLiveSync();
        } else {
          setSyncMenuOpen((open) => !open);
        }
        break;
      case "expand":
        setIsExpanded((expanded) => !expanded);
        break;
      case "sound":
        toggleSound();
        break;
      case "fly":
        lastDirectActionAtRef.current = performance.now();
        primaryAction();
        break;
    }
  }, [primaryAction, selectTheme, stopLiveSync, toggleSound]);

  useEffect(() => {
    const shortcutCommands: Readonly<Record<string, BeatFlightCommandId>> = {
      Digit1: "grid",
      Digit2: "neon",
      Digit3: "maze",
      Digit4: "score",
      KeyF: "expand",
      KeyM: "sound",
      KeyL: "sync",
      KeyS: "song",
    };

    const handleCommand = (event: Event) => {
      const command = (event as CustomEvent<BeatFlightCommandId>).detail;
      if (command) executeCommand(command);
    };

    const handleShortcut = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const isEditable =
        target?.isContentEditable === true ||
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement;
      const command = shortcutCommands[event.code];

      if (
        !command ||
        event.defaultPrevented ||
        event.repeat ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        isEditable
      ) {
        return;
      }

      event.preventDefault();
      executeCommand(command);
    };

    window.addEventListener(BEAT_FLIGHT_COMMAND_EVENT, handleCommand);
    window.addEventListener("keydown", handleShortcut, true);
    return () => {
      window.removeEventListener(BEAT_FLIGHT_COMMAND_EVENT, handleCommand);
      window.removeEventListener("keydown", handleShortcut, true);
    };
  }, [executeCommand]);

  const handleMusicUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    stopLiveSync();
    musicRef.current?.pause();
    if (musicUrlRef.current !== null) {
      URL.revokeObjectURL(musicUrlRef.current);
    }
    const objectUrl = URL.createObjectURL(file);
    musicUrlRef.current = objectUrl;
    setTrackUrl(objectUrl);
    setTrackName(file.name.replace(/\.[^.]+$/, ""));
    audioModeRef.current = "local";
    setAudioMode("local");
    setAnalysisStatus("analyzing");
    beatOffsetRef.current = 0;
    rhythmPulsesRef.current = [];
    trackAnalysisRef.current = null;
    courseRhythmPlanRef.current = [];
    flightRhythmTargetsRef.current = [];
    window.requestAnimationFrame(() => {
      playfieldRef.current?.focus({ preventScroll: true });
    });

    try {
      const audioContext =
        audioContextRef.current ?? new AudioContext({ latencyHint: "interactive" });
      audioContextRef.current = audioContext;
      const musicElement = musicRef.current;
      if (musicElement !== null && mediaSourceRef.current === null) {
        const source = audioContext.createMediaElementSource(musicElement);
        const gain = audioContext.createGain();
        const analyser = audioContext.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.72;
        gain.gain.value = soundEnabledRef.current ? 0.82 : 0;
        source.connect(gain);
        gain.connect(analyser);
        analyser.connect(audioContext.destination);
        mediaSourceRef.current = source;
        musicGainRef.current = gain;
        localAnalyserRef.current = analyser;
        analyserRef.current = analyser;
      } else if (localAnalyserRef.current !== null) {
        analyserRef.current = localAnalyserRef.current;
      }
      const decoded = await audioContext.decodeAudioData(await file.arrayBuffer());
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
      const analysis = analyzeTrack(decoded.getChannelData(0), decoded.sampleRate);
      trackAnalysisRef.current = analysis;
      localTrackAnalysisRef.current = analysis;
      bpmRef.current = analysis.bpm;
      localBpmRef.current = analysis.bpm;
      beatOffsetRef.current = analysis.offsetSeconds;
      localBeatOffsetRef.current = analysis.offsetSeconds;
      rhythmPulsesRef.current = analysis.pulses;
      localRhythmPulsesRef.current = analysis.pulses;
      setBpm(Math.round(analysis.tempoMap[0]?.bpm ?? analysis.bpm));
      setDirectorHud({
        bpm: Math.round(analysis.tempoMap[0]?.bpm ?? analysis.bpm),
        difficulty: 0,
        section: "Preflight",
        state: "flow",
      });
      setAnalysisStatus("ready");
      setAnnouncement(
        `Loaded ${file.name}. Mapped ${analysis.sections.length} song sections, ${analysis.tempoMap.length} tempo regions, and ${analysis.pulses.length} musical accents.`,
      );
    } catch {
      bpmRef.current = DEFAULT_BPM;
      beatOffsetRef.current = 0;
      rhythmPulsesRef.current = [];
      trackAnalysisRef.current = null;
      localTrackAnalysisRef.current = null;
      localRhythmPulsesRef.current = [];
      setBpm(DEFAULT_BPM);
      setAnalysisStatus("error");
      setAnnouncement(
        `Loaded ${file.name}, but its full song map could not be built. Try another audio file.`,
      );
    }
  };

  const isLiveMode = audioMode === "live-system" || audioMode === "live-microphone";
  const rhythmStatus =
    isLiveMode && livePlaybackState === "paused"
      ? "Source paused — run frozen"
      : isLiveMode && livePlaybackState === "resyncing"
        ? "Re-syncing live beat"
        : rhythmHud.cue === "accent"
          ? "Lift — accent"
          : rhythmHud.cue === "resync"
            ? "Course resync"
            : rhythmHud.judgement === "perfect"
              ? "Perfect"
              : rhythmHud.judgement === "good"
                ? "On beat"
                : rhythmHud.judgement === "miss"
                  ? "Find the beat"
                  : "Ready";
  const instruction =
    hud.phase === "ready"
        ? audioMode === "none"
          ? "Choose a song or start Live Sync to begin Beat Flight"
          : isLiveMode
            ? livePlaybackState === "paused"
              ? "Live source paused · start its playback to unlock the run"
              : livePlaybackState === "resyncing"
                ? "Live audio found · rebuilding the beat"
                : "Live sync ready · start playback in the shared source, then fly"
          : analysisStatus === "analyzing"
            ? "Mapping the full song · gameplay unlocks when preflight is ready"
            : analysisStatus === "error"
              ? "This song could not be mapped · choose another audio file"
              : "Song map ready · follow the jump line through each gate"
        : hud.phase === "playing"
          ? `${rhythmStatus} · follow the beat path through the next gate`
          : hud.phase === "dying"
            ? "Collision — the craft is falling"
            : "Tap, click, or press Space to play again";
  const playfieldLabel =
    hud.phase === "ready"
      ? "Start Beat Flight"
      : hud.phase === "playing"
        ? `Beat Flight game, score ${hud.score}. Activate to lift the craft.`
        : hud.phase === "dying"
          ? `Beat Flight game, score ${hud.score}. The craft is falling after a collision.`
          : `Game over with score ${hud.score}. Activate to play again.`;
  return (
    <div
      aria-labelledby={isExpanded ? "expanded-game-title" : undefined}
      aria-modal={isExpanded ? true : undefined}
      className="game-player"
      data-expanded={isExpanded}
      data-live={isLiveMode}
      data-playing={isTrackPlaying}
      data-theme={gameTheme}
      onKeyDown={handleDialogKeyDown}
      ref={playerRef}
      role={isExpanded ? "dialog" : undefined}
    >
      <div aria-hidden="true" className="music-stage">
        <div className="music-stage-aurora" />
        <div className="music-stage-horizon" />
        <div className="music-stage-spectrum">
          {Array.from({ length: 28 }, (_, index) => (
            <i key={index} style={{ "--bar-index": index } as CSSProperties} />
          ))}
        </div>
      </div>
      {isExpanded && (
        <h2 className="sr-only" id="expanded-game-title">
          Expanded Beat Flight game
        </h2>
      )}
      <audio
        loop
        onPause={() => setIsTrackPlaying(false)}
        onPlay={() => setIsTrackPlaying(true)}
        preload="metadata"
        ref={musicRef}
        src={trackUrl ?? undefined}
      />

      <div className="game-chrome">
        <div className="game-switches">
          <div
            aria-label="Visual theme"
            className="game-theme-switch"
            data-selected={gameTheme}
            role="group"
          >
            <button
              aria-label="Use Grid Rush theme"
              aria-keyshortcuts="1"
              aria-pressed={gameTheme === "grid"}
              onClick={() => selectTheme("grid")}
              type="button"
            >
              <span className="theme-swatch theme-swatch-grid" />
              Grid
            </button>
            <button
              aria-label="Use Neon Afterburn theme"
              aria-keyshortcuts="2"
              aria-pressed={gameTheme === "neon"}
              onClick={() => selectTheme("neon")}
              type="button"
            >
              <span className="theme-swatch theme-swatch-neon" />
              Neon
            </button>
            <button
              aria-label="Use Null Maze theme"
              aria-keyshortcuts="3"
              aria-pressed={gameTheme === "maze"}
              onClick={() => selectTheme("maze")}
              type="button"
            >
              <span className="theme-swatch theme-swatch-maze" />
              Maze
            </button>
            <button
              aria-keyshortcuts="4"
              aria-label="Use Living Score theme"
              aria-pressed={gameTheme === "score"}
              onClick={() => selectTheme("score")}
              type="button"
            >
              <span className="theme-swatch theme-swatch-score" />
              Score
            </button>
          </div>
        </div>

        <div className="game-toolbar">
          <div
            aria-label={`Score ${hud.score}, best ${hud.best}`}
            className="game-scoreboard"
          >
            <span>
              Score <strong>{hud.score}</strong>
            </span>
            <span>
              Best <strong>{hud.best}</strong>
            </span>
          </div>

          <div className="game-toolbar-actions">
            <button
              aria-keyshortcuts="F"
              className="game-tool-button game-tool-button-primary"
              onClick={() => setIsExpanded((expanded) => !expanded)}
              type="button"
            >
              {isExpanded ? "Back to page" : "Fill page"}
            </button>
            <button
              aria-keyshortcuts="M"
              aria-label={soundEnabled ? "Mute audio" : "Unmute audio"}
              aria-pressed={!soundEnabled}
              className="game-tool-button game-tool-button-icon"
              onClick={toggleSound}
              title={soundEnabled ? "Mute audio (M)" : "Unmute audio (M)"}
              type="button"
            >
              <StereoIcon muted={!soundEnabled} />
            </button>
          </div>
        </div>

        <div className="rhythm-controls">
          <input
            accept="audio/*"
            hidden
            onChange={(event) => void handleMusicUpload(event)}
            ref={musicInputRef}
            type="file"
          />
          <div className="rhythm-source-actions">
            <button
              aria-keyshortcuts="S"
              className="rhythm-source-button rhythm-track-button"
              onClick={() => musicInputRef.current?.click()}
              ref={musicButtonRef}
              type="button"
            >
              <span aria-hidden="true">♫</span>
              <span>
                <small>
                  {audioMode === "local" && trackName
                    ? "Playing your track"
                    : "Local audio"}
                </small>
                <strong>{trackName ?? "Choose a song"}</strong>
              </span>
            </button>
            <button
              aria-expanded={syncMenuOpen}
              aria-keyshortcuts="L"
              aria-label={isLiveMode ? "Stop live audio sync" : "Open live audio sync"}
              className="rhythm-source-button rhythm-sync-button"
              data-live={isLiveMode}
              disabled={syncStatus === "requesting"}
              onClick={() => {
                if (isLiveMode) stopLiveSync();
                else setSyncMenuOpen((open) => !open);
              }}
              type="button"
            >
              <span aria-hidden="true" className="rhythm-sync-icon">
                {isLiveMode ? "●" : "⌁"}
              </span>
              <span>
                <small>{isLiveMode ? liveSourceLabel : "Live input"}</small>
                <strong>
                  {syncStatus === "requesting"
                    ? "Connecting…"
                    : isLiveMode
                      ? "Stop sync"
                      : "Sync"}
                </strong>
              </span>
            </button>
          </div>
          <div
            aria-label={`Automatic live tempo ${bpm} beats per minute`}
            className="rhythm-bpm-control rhythm-tempo-display"
          >
            <span>
              LIVE BPM <strong>{bpm}</strong>
            </span>
            <small>AUTO · {directorHud.section}</small>
          </div>
          {syncMessage !== null && (
            <p
              aria-live={syncStatus === "error" ? "assertive" : "polite"}
              className="sync-status-message"
              data-tone={
                syncStatus === "error" || livePlaybackState === "paused"
                  ? "warning"
                  : "info"
              }
              role={syncStatus === "error" ? "alert" : "status"}
            >
              {syncMessage}
            </p>
          )}
          {syncMenuOpen && !isLiveMode && (
            <div
              aria-label="Choose a live audio source"
              className="sync-source-panel"
              data-computer-audio={computerAudioAvailable}
              role="dialog"
            >
              <div>
                <strong>Sync a live source</strong>
                <small>Analyzed on this device. Nothing is recorded or uploaded.</small>
              </div>
              {audioCaptureChecked && computerAudioAvailable ? (
                <button onClick={() => void startLiveSync("system")} type="button">
                  <span aria-hidden="true">▣</span>
                  <span>
                    <strong>Computer audio · Experimental</strong>
                    <small>Uses the screen-share picker and still depends on the selected source providing audio.</small>
                  </span>
                </button>
              ) : (
                <div className="sync-source-unavailable">
                  <span aria-hidden="true">×</span>
                  <span>
                    <strong>Computer audio unavailable</strong>
                    <small>This browser can share the picture, but not a dependable audio stream.</small>
                  </span>
                </div>
              )}
              <button onClick={() => void startLiveSync("microphone")} type="button">
                <span aria-hidden="true">◉</span>
                <span>
                  <strong>Microphone</strong>
                  <small>Fallback for speakers or unsupported browsers.</small>
                </span>
              </button>
              <small className="sync-source-note">
                {computerAudioAvailable
                  ? "Computer audio remains browser-dependent. If it is silent, use Microphone or a local audio file. Beat Flight never displays or processes shared video."
                  : "Use Microphone for external playback, or choose a local audio file for the most accurate mapping."}
              </small>
            </div>
          )}
          <div aria-live="polite" className="rhythm-readout">
            <span className="rhythm-now-playing">
              <i aria-hidden="true" data-playing={isTrackPlaying} />
              {isTrackPlaying
                ? `${directorHud.section} · ${directorHud.bpm} BPM`
                : rhythmStatus}
            </span>
            <strong>
              {directorHud.state === "surprise"
                ? "Switch-up"
                : directorHud.state === "recovery"
                  ? "Recovery"
                  : `${rhythmHud.combo}× · ${rhythmHud.points.toLocaleString()} pts`}
            </strong>
            {analysisStatus === "analyzing" && <small>Mapping full song…</small>}
            {analysisStatus === "error" && <small>Map failed</small>}
          </div>
        </div>
      </div>

      <button
        aria-describedby="game-instructions"
        aria-disabled={audioMode !== "none" && analysisStatus !== "ready"}
        aria-keyshortcuts="Space ArrowUp W"
        aria-label={playfieldLabel}
        className="game-playfield"
        onClick={handlePlayfieldClick}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={handlePlayfieldKeyDown}
        onPointerDown={handlePointerDown}
        ref={playfieldRef}
        type="button"
      >
        <canvas
          aria-hidden="true"
          height={VIEWPORT_HEIGHT}
          ref={canvasRef}
          width={VIEWPORT_WIDTH}
        />
      </button>

      <p className="game-instructions" id="game-instructions">
        {instruction}
        {isExpanded && " · Escape returns to the page"}
      </p>
      <p aria-atomic="true" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
