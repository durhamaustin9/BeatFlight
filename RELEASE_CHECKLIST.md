# Public release checklist

The repository is technically prepared for a public branch. Complete the
owner-specific items below before announcing or deploying it.

- [ ] Choose and add a `LICENSE`, or explicitly keep the repository
  all-rights-reserved.
- [ ] Confirm the Beat Flight name and visual identity are clear for the regions
  and uses you plan to launch in. `ASSET_PROVENANCE.md` records the art origin
  but is not legal clearance.
- [ ] Initialize Git if needed, create the intended public branch, and review
  the complete first commit before pushing.
- [ ] Enable GitHub Actions, Dependabot alerts, secret scanning, push
  protection, and private vulnerability reporting in repository settings.
- [ ] Protect the public branch and require the CI workflow to pass before
  merging.
- [ ] Configure the deployment for HTTPS, then evaluate HSTS at the hosting
  layer after the final domain is known.
- [ ] Run `npm ci` and `npm run check` from a clean checkout.
- [ ] Test touch, mouse, keyboard, sound, and the fill-page mode on the target
  desktop and mobile browsers.
