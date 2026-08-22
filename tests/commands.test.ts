import assert from "node:assert/strict";
import test from "node:test";

import { BEAT_FLIGHT_COMMANDS } from "../src/game/commands.ts";

test("assigns every Beat Flight control a unique command and key", () => {
  const ids = BEAT_FLIGHT_COMMANDS.map((command) => command.id);
  const keys = BEAT_FLIGHT_COMMANDS.map((command) => command.key.toLowerCase());

  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(keys).size, keys.length);
});
