export const BEAT_FLIGHT_COMMAND_EVENT = "beat-flight-command";

export type BeatFlightCommandId =
  | "grid"
  | "neon"
  | "maze"
  | "score"
  | "song"
  | "sync"
  | "expand"
  | "sound"
  | "fly";

export interface BeatFlightCommand {
  readonly id: BeatFlightCommandId;
  readonly key: string;
  readonly label: string;
}

export const BEAT_FLIGHT_COMMANDS: readonly BeatFlightCommand[] = [
  { id: "grid", key: "1", label: "Grid" },
  { id: "neon", key: "2", label: "Neon" },
  { id: "maze", key: "3", label: "Null Maze" },
  { id: "score", key: "4", label: "Living Score" },
  { id: "song", key: "S", label: "Choose song" },
  { id: "sync", key: "L", label: "Sync audio" },
  { id: "expand", key: "F", label: "Fill page" },
  { id: "sound", key: "M", label: "Mute" },
  { id: "fly", key: "Space", label: "Fly" },
];
