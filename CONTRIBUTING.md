# Contributing

1. `npm ci && npm test` must pass; `npm run typecheck` must be clean. Add tests with the change (TESTING.md lists what exists).
2. Keep changes small and focused; do not add dependencies without a reason recorded in DECISIONS.md.
3. User data is sacred: nothing may overwrite or delete user files without an archive path; derived data stays rebuildable.
4. Features that touch agents must keep the permission model (docs/DEVELOPER_GUIDE.md) and the audit log intact.
5. Update CHANGELOG.md; regenerate `docs/openapi.json`, `docs/schemas/`, `docs/MCP_TOOLS.md` if tools or formats change
   (tests fail when they are stale).
6. Security issues: see SECURITY.md; do not open public issues with exploit details.
Licence: MIT.
