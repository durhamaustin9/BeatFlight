# Contributing to Beat Flight

## Local setup

Beat Flight uses Node.js 24 and npm 11. From the repository root:

```bash
npm ci
npm run dev
```

Run the complete release check before opening a pull request:

```bash
npm run check
```

## Project guidelines

- Keep the game API-free unless a feature clearly requires a server.
- Do not commit credentials, local environment files, build output, or editor
  state.
- Do not add reference-game art, audio, names, or other third-party assets
  without documented permission.
- When changing shipped art, use a content-hashed filename, update every code
  reference, and record the source in `ASSET_PROVENANCE.md`.
- Keep gameplay usable with touch, mouse, and keyboard controls, and preserve
  the accessible labels and live status messages.
- Add or update deterministic engine tests when physics, scoring, or collision
  behavior changes.
