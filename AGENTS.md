<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Goal Diggers

- Read `docs/ROADMAP.md` and `docs/ENGINEERING_STANDARDS.md` before planning work. See `docs/ARCHITECTURE.md` for ownership and `docs/BASELINE.md` for the dated release snapshot. Recheck hosted state before any release.
- Protect the Depot at `/`. Players set incentives, never robot orders. Keep rendering, cosmetics and wall-clock time out of scored decisions. Changes to replay outcomes require explicit versioning and fixtures.
- Work locally on `dev` or a scoped branch from it. Agree on shared contracts first; give each file one owner. Review the integrated diff independently. No commit, push, preview, production deploy or hosted migration without explicit approval.
- Local URLs do not imply a local database. Never submit test scores or write test data to a shared or unverified database. Use mocks or a verified isolated local stack.
