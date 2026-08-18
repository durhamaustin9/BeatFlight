"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { GAME_ASSETS, type BackgroundTheme } from "@/game/assets";
import {
  BIRD_HEIGHT,
  BIRD_START_X,
  BIRD_START_Y,
  BIRD_WIDTH,
  GROUND_Y,
  PIPE_HEIGHT,
  PIPE_SPEED,
  PIPE_WIDTH,
  VIEWPORT_HEIGHT,
  VIEWPORT_WIDTH,
  createGameEngine,
  type GlowflightEngine,
  type GameState,
} from "@/game/engine";

type FlightFrame = "down" | "mid" | "up";
type SoundName = "die" | "hit" | "point" | "swoosh" | "wing";
type AssetStatus = "loading" | "ready" | "error";

interface VisualTheme {
  readonly background: BackgroundTheme;
}

interface LoadedSprites {
  readonly backgrounds: Record<BackgroundTheme, HTMLImageElement>;
  readonly characterSheet: HTMLImageElement;
  readonly gate: HTMLImageElement;
  readonly platform: HTMLImageElement;
}

interface HudState {
  readonly phase: GameState["phase"];
  readonly score: number;
  readonly best: number;
}

const BEST_SCORE_KEY = "glowflight-best-score";
const SOUND_KEY = "glowflight-sound-enabled";
const GAME_OVER_INPUT_LOCK_MS = 450;
const BASE_LOOP_WIDTH = 48;
const CHARACTER_DRAW_WIDTH = 42;
const CHARACTER_DRAW_HEIGHT = 32;
const FLAP_FRAMES: readonly FlightFrame[] = ["up", "mid", "down", "mid"];
const FRAME_INDEX: Readonly<Record<FlightFrame, number>> = {
  up: 0,
  mid: 1,
  down: 2,
};
const DEFAULT_VISUALS: VisualTheme = {
  background: "dawn",
};

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Unable to load ${source}`));
    image.src = source;
  });
}

async function loadImageRecord<Key extends string>(
  sources: Readonly<Record<Key, string>>,
): Promise<Record<Key, HTMLImageElement>> {
  const entries = await Promise.all(
    (Object.entries(sources) as [Key, string][]).map(
      async ([key, source]) => [key, await loadImage(source)] as const,
    ),
  );

  return Object.fromEntries(entries) as Record<Key, HTMLImageElement>;
}

async function loadSprites(): Promise<LoadedSprites> {
  const [backgrounds, characterSheet, gate, platform] = await Promise.all([
    loadImageRecord(GAME_ASSETS.backgrounds),
    loadImage(GAME_ASSETS.characterSheet),
    loadImage(GAME_ASSETS.gate),
    loadImage(GAME_ASSETS.platform),
  ]);

  return {
    backgrounds,
    characterSheet,
    gate,
    platform,
  };
}

function chooseVisualTheme(): VisualTheme {
  const backgrounds: readonly BackgroundTheme[] = ["dawn", "night"];

  return {
    background: backgrounds[Math.floor(Math.random() * backgrounds.length)],
  };
}

function drawScore(
  context: CanvasRenderingContext2D,
  score: number,
  y: number,
  size = 34,
  centerX = VIEWPORT_WIDTH / 2,
): void {
  context.save();
  context.font = `900 ${size}px ui-rounded, "Arial Rounded MT Bold", Arial, sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "top";
  context.lineJoin = "round";
  context.lineWidth = Math.max(3, Math.round(size * 0.14));
  context.strokeStyle = "#24183f";
  context.fillStyle = "#fff3bd";
  context.strokeText(String(Math.max(0, Math.trunc(score))), centerX, y);
  context.fillText(String(Math.max(0, Math.trunc(score))), centerX, y);
  context.restore();
}

function drawGameOverPanel(
  context: CanvasRenderingContext2D,
  score: number,
  best: number,
): void {
  context.save();
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.lineJoin = "round";
  context.font = '900 27px ui-rounded, "Arial Rounded MT Bold", Arial, sans-serif';
  context.lineWidth = 6;
  context.strokeStyle = "#24183f";
  context.fillStyle = "#ffe7a0";
  context.strokeText("LIGHT LOST", VIEWPORT_WIDTH / 2, 154);
  context.fillText("LIGHT LOST", VIEWPORT_WIDTH / 2, 154);

  context.fillStyle = "rgb(24 19 44 / 88%)";
  context.strokeStyle = "#d8a7ff";
  context.lineWidth = 3;
  context.beginPath();
  context.roundRect(42, 192, 204, 126, 14);
  context.fill();
  context.stroke();

  context.fillStyle = "#c9b8df";
  context.font = '800 10px ui-rounded, "Arial Rounded MT Bold", Arial, sans-serif';
  context.fillText("RUN", 96, 216);
  context.fillText("BEST", 192, 216);
  drawScore(context, score, 229, 24, 96);
  drawScore(context, best, 229, 24, 192);

  context.fillStyle = "#fff3bd";
  context.font = '800 12px ui-rounded, "Arial Rounded MT Bold", Arial, sans-serif';
  context.fillText("TAP TO RELIGHT", VIEWPORT_WIDTH / 2, 292);
  context.restore();
}

function drawCharacterFrame(
  context: CanvasRenderingContext2D,
  sprites: LoadedSprites,
  frameName: FlightFrame,
  x: number,
  y: number,
  rotationDegrees = 0,
): void {
  const sheet = sprites.characterSheet;
  const sourceWidth = sheet.naturalWidth / 3;
  const sourceX = FRAME_INDEX[frameName] * sourceWidth;
  const centerX = Math.round(x) + BIRD_WIDTH / 2;
  const centerY = Math.round(y) + BIRD_HEIGHT / 2;

  context.save();
  context.imageSmoothingEnabled = true;
  context.translate(centerX, centerY);
  context.rotate((rotationDegrees * Math.PI) / 180);
  context.drawImage(
    sheet,
    sourceX,
    0,
    sourceWidth,
    sheet.naturalHeight,
    -CHARACTER_DRAW_WIDTH / 2,
    -CHARACTER_DRAW_HEIGHT / 2,
    CHARACTER_DRAW_WIDTH,
    CHARACTER_DRAW_HEIGHT,
  );
  context.restore();
}

function drawCharacter(
  context: CanvasRenderingContext2D,
  sprites: LoadedSprites,
  state: GameState,
): void {
  const frameIndex = Math.floor(state.elapsedMs / 100) % FLAP_FRAMES.length;
  const rotationDegrees =
    state.phase === "game-over"
      ? 90
      : Math.min(90, Math.max(-25, state.bird.velocityY * 0.3));

  drawCharacterFrame(
    context,
    sprites,
    FLAP_FRAMES[frameIndex],
    state.bird.x,
    state.bird.y,
    rotationDegrees,
  );
}

function drawReadyCharacter(
  context: CanvasRenderingContext2D,
  sprites: LoadedSprites,
  renderTimeMs: number,
): void {
  const frameIndex = Math.floor(renderTimeMs / 100) % FLAP_FRAMES.length;
  const bobOffset = Math.round(Math.sin(renderTimeMs / 260) * 8);

  drawCharacterFrame(
    context,
    sprites,
    FLAP_FRAMES[frameIndex],
    BIRD_START_X,
    BIRD_START_Y + bobOffset,
  );
}

function drawReadyOverlay(context: CanvasRenderingContext2D): void {
  context.save();
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.lineJoin = "round";
  context.font = '900 28px ui-rounded, "Arial Rounded MT Bold", Arial, sans-serif';
  context.lineWidth = 6;
  context.strokeStyle = "#24183f";
  context.fillStyle = "#fff0ad";
  context.strokeText("GLOWFLIGHT", VIEWPORT_WIDTH / 2, 84);
  context.fillText("GLOWFLIGHT", VIEWPORT_WIDTH / 2, 84);

  context.fillStyle = "rgb(24 19 44 / 78%)";
  context.strokeStyle = "#d8a7ff";
  context.lineWidth = 2;
  context.beginPath();
  context.roundRect(75, 125, 138, 55, 12);
  context.fill();
  context.stroke();

  context.fillStyle = "#fff3bd";
  context.font = '800 12px ui-rounded, "Arial Rounded MT Bold", Arial, sans-serif';
  context.fillText("TAP TO LIFT", VIEWPORT_WIDTH / 2, 146);
  context.fillStyle = "#c9b8df";
  context.font = '700 9px ui-rounded, "Arial Rounded MT Bold", Arial, sans-serif';
  context.fillText("THREAD THE CRYSTALS", VIEWPORT_WIDTH / 2, 164);
  context.restore();
}

function drawGame(
  context: CanvasRenderingContext2D,
  sprites: LoadedSprites,
  state: GameState,
  visuals: VisualTheme,
  groundOffset: number,
  best: number,
  renderTimeMs: number,
): void {
  context.save();
  context.clearRect(0, 0, VIEWPORT_WIDTH, VIEWPORT_HEIGHT);
  context.imageSmoothingEnabled = true;
  context.drawImage(
    sprites.backgrounds[visuals.background],
    0,
    0,
    VIEWPORT_WIDTH,
    VIEWPORT_HEIGHT,
  );
  context.imageSmoothingEnabled = false;

  if (state.phase !== "ready") {
    for (const pipe of state.pipes) {
      const pipeX = Math.round(pipe.x);
      const gapTop = Math.round(pipe.gapTop);
      const gapBottom = Math.round(pipe.gapBottom);

      context.save();
      context.translate(pipeX + PIPE_WIDTH, gapTop);
      context.rotate(Math.PI);
      context.drawImage(sprites.gate, 0, 0, PIPE_WIDTH, PIPE_HEIGHT);
      context.restore();
      context.drawImage(
        sprites.gate,
        pipeX,
        gapBottom,
        PIPE_WIDTH,
        PIPE_HEIGHT,
      );
    }
  }

  context.drawImage(
    sprites.platform,
    -Math.round(groundOffset),
    GROUND_Y,
    336,
    112,
  );

  if (state.phase === "ready") {
    drawReadyCharacter(context, sprites, renderTimeMs);
    drawReadyOverlay(context);
  } else {
    if (state.phase === "playing" || state.phase === "dying") {
      drawScore(context, state.score, 43);
    }

    drawCharacter(context, sprites, state);

    if (state.phase === "game-over") {
      drawGameOverPanel(context, state.score, best);
    }
  }

  context.restore();
}

export function GlowflightGame() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const playfieldRef = useRef<HTMLButtonElement | null>(null);
  const playerRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const engineRef = useRef<GlowflightEngine | null>(null);
  const spritesRef = useRef<LoadedSprites | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const visualsRef = useRef<VisualTheme>(DEFAULT_VISUALS);
  const groundOffsetRef = useRef(0);
  const bestScoreRef = useRef(0);
  const soundEnabledRef = useRef(true);
  const assetsReadyRef = useRef(false);
  const gameOverAtRef = useRef(0);
  const dieTimerRef = useRef<number | null>(null);
  const lastEnginePhaseRef = useRef<GameState["phase"]>("ready");
  const lastDirectActionAtRef = useRef(0);

  if (engineRef.current === null) {
    engineRef.current = createGameEngine();
  }

  const [assetStatus, setAssetStatus] = useState<AssetStatus>("loading");
  const [isExpanded, setIsExpanded] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [announcement, setAnnouncement] = useState(
    "Ready. Tap, click, or press Space to start.",
  );
  const [hud, setHud] = useState<HudState>({
    phase: "ready",
    score: 0,
    best: 0,
  });

  const playSound = useCallback((name: SoundName) => {
    if (!soundEnabledRef.current) {
      return;
    }

    const AudioContextClass =
      window.AudioContext ??
      (
        window as typeof window & {
          webkitAudioContext?: typeof AudioContext;
        }
      ).webkitAudioContext;

    if (AudioContextClass === undefined) {
      return;
    }

    const audioContext =
      audioContextRef.current ??
      new AudioContextClass({ latencyHint: "interactive" });
    audioContextRef.current = audioContext;

    if (audioContext.state === "suspended") {
      void audioContext.resume().catch(() => {
        // A later trusted gameplay action can unlock audio.
      });
    }

    const sounds: Record<
      SoundName,
      {
        readonly type: OscillatorType;
        readonly from: number;
        readonly to: number;
        readonly duration: number;
        readonly volume: number;
      }
    > = {
      wing: {
        type: "triangle",
        from: 360,
        to: 620,
        duration: 0.075,
        volume: 0.1,
      },
      point: {
        type: "sine",
        from: 620,
        to: 1040,
        duration: 0.16,
        volume: 0.12,
      },
      hit: {
        type: "square",
        from: 180,
        to: 90,
        duration: 0.11,
        volume: 0.08,
      },
      die: {
        type: "sawtooth",
        from: 260,
        to: 55,
        duration: 0.34,
        volume: 0.07,
      },
      swoosh: {
        type: "triangle",
        from: 210,
        to: 520,
        duration: 0.2,
        volume: 0.08,
      },
    };
    const sound = sounds[name];
    const startTime = audioContext.currentTime;
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();

    oscillator.type = sound.type;
    oscillator.frequency.setValueAtTime(sound.from, startTime);
    oscillator.frequency.exponentialRampToValueAtTime(
      sound.to,
      startTime + sound.duration,
    );
    gain.gain.setValueAtTime(sound.volume, startTime);
    gain.gain.exponentialRampToValueAtTime(
      0.0001,
      startTime + sound.duration,
    );
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start(startTime);
    oscillator.stop(startTime + sound.duration);
  }, []);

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

  const primaryAction = useCallback(() => {
    if (!assetsReadyRef.current || engineRef.current === null) {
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
      visualsRef.current = chooseVisualTheme();
      groundOffsetRef.current = 0;
      const nextState = engine.flap();
      lastEnginePhaseRef.current = nextState.phase;
      setHud({
        phase: nextState.phase,
        score: nextState.score,
        best: bestScoreRef.current,
      });
      setAnnouncement("New game started.");
      playSound("swoosh");
      playSound("wing");
      return;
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
    playSound("wing");
  }, [playSound]);

  const exitExpanded = useCallback(() => {
    setIsExpanded(false);
  }, []);

  useEffect(() => {
    let cancelled = false;

    void loadSprites()
      .then((sprites) => {
        if (cancelled) {
          return;
        }

        spritesRef.current = sprites;
        assetsReadyRef.current = true;
        setAssetStatus("ready");
      })
      .catch(() => {
        if (!cancelled) {
          setAssetStatus("error");
          setAnnouncement("The game assets could not be loaded.");
        }
      });

    return () => {
      cancelled = true;
    };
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
      } catch {
        // Privacy modes can disable storage; default values remain usable.
      }
    });

    return () => {
      window.cancelAnimationFrame(storageFrame);

      if (audioContextRef.current !== null) {
        void audioContextRef.current.close();
        audioContextRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (assetStatus !== "ready") {
      return;
    }

    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    const engine = engineRef.current;
    const sprites = spritesRef.current;

    if (
      canvas === null ||
      context == null ||
      engine === null ||
      sprites === null
    ) {
      return;
    }

    let animationFrame = 0;
    let lastTime = performance.now();
    let paused = document.hidden;

    const handleVisibilityChange = () => {
      paused = document.hidden;
      lastTime = performance.now();

      if (paused) {
        if (dieTimerRef.current !== null) {
          window.clearTimeout(dieTimerRef.current);
          dieTimerRef.current = null;
        }

        if (audioContextRef.current?.state === "running") {
          void audioContextRef.current.suspend();
        }
      }
    };

    const renderFrame = (now: number) => {
      const deltaMs = now - lastTime;
      lastTime = now;

      if (!paused) {
        const previousPhase = lastEnginePhaseRef.current;
        const result = engine.step(deltaMs);

        if (
          result.state.phase === "ready" ||
          result.state.phase === "playing"
        ) {
          groundOffsetRef.current =
            (groundOffsetRef.current +
              (PIPE_SPEED * result.deltaMs) / 1000) %
            BASE_LOOP_WIDTH;
        }

        for (const event of result.events) {
          if (event.type === "score") {
            setHud((currentHud) => ({
              ...currentHud,
              score: event.score,
            }));
            setAnnouncement(`Score ${event.score}.`);
            playSound("point");
          } else {
            if (result.state.phase === "dying") {
              setHud((currentHud) => ({
                ...currentHud,
                phase: "dying",
                score: result.state.score,
              }));
              setAnnouncement("Collision. Lumi is falling.");
            }

            playSound("hit");

            if (dieTimerRef.current !== null) {
              window.clearTimeout(dieTimerRef.current);
            }

            dieTimerRef.current = window.setTimeout(() => {
              playSound("die");
              dieTimerRef.current = null;
            }, 110);
          }
        }

        if (
          result.state.phase === "game-over" &&
          previousPhase !== "game-over"
        ) {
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

      drawGame(
        context,
        sprites,
        engine.getState(),
        visualsRef.current,
        groundOffsetRef.current,
        bestScoreRef.current,
        now,
      );
      animationFrame = window.requestAnimationFrame(renderFrame);
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    animationFrame = window.requestAnimationFrame(renderFrame);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.cancelAnimationFrame(animationFrame);
      if (dieTimerRef.current !== null) {
        window.clearTimeout(dieTimerRef.current);
        dieTimerRef.current = null;
      }
    };
  }, [assetStatus, playSound, updateBestScore]);

  useEffect(() => {
    const handleWindowKeyDown = (event: KeyboardEvent) => {
      if (event.code === "Escape" && isExpanded) {
        event.preventDefault();
        exitExpanded();
      }
    };

    window.addEventListener("keydown", handleWindowKeyDown);
    return () => window.removeEventListener("keydown", handleWindowKeyDown);
  }, [exitExpanded, isExpanded]);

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

  const toggleSound = () => {
    const nextEnabled = !soundEnabledRef.current;
    soundEnabledRef.current = nextEnabled;
    setSoundEnabled(nextEnabled);

    try {
      window.localStorage.setItem(SOUND_KEY, String(nextEnabled));
    } catch {
      // The toggle remains effective for the current session.
    }

    if (!nextEnabled) {
      if (audioContextRef.current?.state === "running") {
        void audioContextRef.current.suspend();
      }
    } else if (audioContextRef.current?.state === "suspended") {
      void audioContextRef.current.resume();
    }
  };

  const instruction =
    assetStatus === "error"
      ? "The game art could not be loaded."
      : hud.phase === "ready"
        ? "Tap, click, or press Space to start"
        : hud.phase === "playing"
          ? "Tap, click, Space, ↑, or W to lift"
          : hud.phase === "dying"
            ? "Collision — Lumi is falling"
            : "Tap, click, or press Space to play again";
  const playfieldLabel =
    hud.phase === "ready"
      ? "Start Glowflight"
      : hud.phase === "playing"
        ? `Glowflight game, score ${hud.score}. Activate to lift Lumi.`
        : hud.phase === "dying"
          ? `Glowflight game, score ${hud.score}. Lumi is falling after a collision.`
          : `Game over with score ${hud.score}. Activate to play again.`;

  return (
    <div
      aria-labelledby={isExpanded ? "expanded-game-title" : undefined}
      aria-modal={isExpanded ? true : undefined}
      className="game-player"
      data-expanded={isExpanded}
      onKeyDown={handleDialogKeyDown}
      ref={playerRef}
      role={isExpanded ? "dialog" : undefined}
    >
      <h2 className="sr-only" id="expanded-game-title">
        Expanded Glowflight game
      </h2>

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
            className="game-tool-button game-tool-button-primary"
            onClick={() => setIsExpanded((expanded) => !expanded)}
            type="button"
          >
            {isExpanded ? "Back to page" : "Fill page"}
          </button>
          <button
            aria-pressed={soundEnabled}
            className="game-tool-button"
            onClick={toggleSound}
            type="button"
          >
            {soundEnabled ? "Sound on" : "Sound off"}
          </button>
        </div>
      </div>

      <button
        aria-describedby="game-instructions"
        aria-disabled={assetStatus !== "ready"}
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
        {assetStatus !== "ready" && (
          <span className="game-loading-message">
            {assetStatus === "loading" ? "Loading game…" : "Unable to load game"}
          </span>
        )}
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
