"use client";

import {
  BEAT_FLIGHT_COMMANDS,
  BEAT_FLIGHT_COMMAND_EVENT,
  type BeatFlightCommandId,
} from "@/game/commands";

function sendCommand(command: BeatFlightCommandId) {
  window.dispatchEvent(
    new CustomEvent<BeatFlightCommandId>(BEAT_FLIGHT_COMMAND_EVENT, {
      detail: command,
    }),
  );
}

export function BeatFlightCommands() {
  return (
    <div aria-label="Beat Flight keyboard commands" className="command-list">
      {BEAT_FLIGHT_COMMANDS.map((command) => (
        <button
          className="command-chip"
          key={command.id}
          onClick={() => sendCommand(command.id)}
          type="button"
        >
          <kbd>{command.key}</kbd>
          <span>{command.label}</span>
        </button>
      ))}
    </div>
  );
}
