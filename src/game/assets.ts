const ASSET_ROOT = "/beat-flight";

export const GAME_ASSETS = {
  backgrounds: {
    dawn: `${ASSET_ROOT}/dawn-sky.adf0c1f0.png`,
    night: `${ASSET_ROOT}/night-sky.76e9c4e7.png`,
  },
  characterSheet: `${ASSET_ROOT}/lumi-flight-sheet.705d2ed0.png`,
  gate: `${ASSET_ROOT}/crystal-gate.70bdd005.svg`,
  platform: `${ASSET_ROOT}/platform.7c1549aa.svg`,
} as const;

export type BackgroundTheme = keyof typeof GAME_ASSETS.backgrounds;
