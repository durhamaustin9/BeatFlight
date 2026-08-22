# Beat Flight

![Beat Flight — fly the music](public/beat-flight-social-card.png)

[Play Beat Flight](https://beatflight.austindurham.info) ·
[GitHub repository](https://github.com/durhamaustin9/BeatFlight)

Beat Flight is a web-based rhythm game that builds on the one-button flight
concepts popularized by games like Flappy Bird, then gives players a new way to
experience their own music. Built with Next.js, TypeScript, HTML Canvas, and the
Web Audio API, every track shapes the timing, visuals, and challenge of each run.

## Local development

Beat Flight targets Node.js 24 and npm 11. The exact npm release is recorded in
`package.json`.

```bash
npm ci
npm run dev
```

Then open [http://localhost:3000](http://localhost:3000).

## Available checks

```bash
npm run check
```

That command runs ESLint, TypeScript, deterministic engine tests, and a
production build. The same checks run in GitHub Actions on pushes and pull
requests.

The project is intentionally API-free for now. Game state, local-song analysis,
and Live Sync analysis run entirely in the browser. Font Awesome is also
intentionally deferred until the interface needs an icon that cannot be
expressed clearly without it.

## Game assets

All shipped art is original to this project. The dawn/night backgrounds and
original flight sheet was generated for Beat Flight, while the crystal gate,
platform, app icon, canvas UI, and score styling were created directly in the
project. No third-party audio is bundled; tracks selected for play remain local
to the browser. See `ASSET_PROVENANCE.md` for details.

## Public release

The repository includes security headers, immutable caching for content-hashed
game assets, Dependabot configuration, contributor guidance, a vulnerability
reporting policy, and custom error pages. Review `RELEASE_CHECKLIST.md` before
publishing. Release deployments to Atlas are documented in `DEPLOYMENT.md`. A
license is deliberately not selected here because that is an owner decision.

## Playing

- Choose a local audio file and wait for its song map to finish.
- Or choose **Sync** (keyboard: L), then share computer audio or use the
  microphone fallback. Live sources are temporary sessions rather than saved
  songs: Beat Flight analyzes them in memory and never records or uploads them.
- Computer audio is experimental and only offered on desktop Chromium-family
  browsers, which are still allowed to return a video-only stream. Firefox,
  Safari, and mobile users get the microphone path instead. Local files remain
  the most accurate and dependable source.
- Live Sync uses its own monotonic session clock. Pausing the source freezes the
  run after sustained silence; resuming, seeking, rewinding, or changing songs
  clears stale beat timing and automatically locks onto the new audio.
- Tap or click the playfield to start and lift the craft.
- On a keyboard, use Space, Arrow Up, or W.
- Use **Fill page** for an immersive phone or desktop view, then **Back to page**
  (or Escape) to return without losing the current run.
- Best score and sound preference are stored only in the current browser.
