# Release process

1. Update `version` in package.json and add a `## <version> — <date> — <title>` section to CHANGELOG.md.
2. `npm test`, then `npm pack` and install the tarball globally into a temp prefix (CI does this on every push).
3. Commit, tag `v<version>`, push the tag. `.github/workflows/release.yml` re-runs typecheck and tests, checks the
   tag matches package.json, packs, and publishes a GitHub release with the tarball, `SHA256SUMS` and the changelog
   section as notes.

The package is **not published to npm** (`"private": true`) until the owner decides on the package name and account.
Install from a release:

```bash
npm install -g https://github.com/yazhiniyanMS/seconds-lab/releases/download/v0.10.0/brainos-0.10.0.tgz
```

Packaging: development runs `src/*.ts` directly; `npm pack` runs `scripts/build.ts` (prepack), which compiles to
`dist/` because Node does not strip types inside `node_modules`. `bin/brain.js` uses `src/` when present, else `dist/`.

Not done: signed desktop installers (.dmg/.msi) — they need the owner's signing certificates (DECISIONS.md D27).
