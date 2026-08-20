# Glowflight

An original one-button browser arcade game built with Next.js, Turbopack,
TypeScript, Mantine, and Tailwind CSS. Guide Lumi, a tiny mechanical moth,
through crystal gates in a painted fantasy sky.

## Local development

Glowflight targets Node.js 24 and npm 11. The exact npm release is recorded in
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

The project is intentionally API-free for now. Game state and the game loop run
entirely in the browser. Font Awesome is also intentionally deferred until
the interface needs an icon that cannot be expressed clearly without it.

## Game assets

All shipped art is original to this project. The dawn/night backgrounds and
Lumi flight sheet were generated for Glowflight, while the crystal gate,
platform, app icon, canvas UI, and score styling were created directly in the
project. Sound effects are synthesized at runtime with the Web Audio API, so no
third-party recordings are bundled. See `ASSET_PROVENANCE.md` for details.

## Public release

The repository includes security headers, immutable caching for content-hashed
game assets, Dependabot configuration, contributor guidance, a vulnerability
reporting policy, and custom error pages. Review `RELEASE_CHECKLIST.md` before
publishing. Release deployments to Atlas are documented in `DEPLOYMENT.md`. A
license is deliberately not selected here because that is an owner decision.

## Playing

- Tap or click the playfield to start and lift Lumi.
- On a keyboard, use Space, Arrow Up, or W.
- Use **Fill page** for an immersive phone or desktop view, then **Back to page**
  (or Escape) to return without losing the current run.
- Best score and sound preference are stored only in the current browser.
# Glowflight
