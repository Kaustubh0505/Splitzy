# Milestone 1 verification

Verified locally on 7 November 2026. Application: http://localhost:3100.

## Functional checks

- 24 financial/API tests passed: allocation conservation, paise rounding, exact and multi-part splits, invalid participants/totals/dates, balances, recorded payments, idempotency, transaction rollback, stale edits, competing writes, owner/member permissions, invitation revocation/expiry, archival, session rotation/replay and logout.
- 6 browser workflows passed across desktop Chrome and mobile Chromium emulation: registration, group creation, live split preview, dialog focus/Escape, invitation acceptance in another account, multi-part splits with excluded participants, manual repayment, expense reversal and restoration, and reduced motion.
- Additional QA captures cover 1440px desktop, 390px mobile, 320px narrow, 768px tablet, the observed 505px app viewport, authentication and expense editing. Overflow assertions passed. Mobile navigation focus, Escape and focus restoration passed.
- TypeScript, ESLint and production Next.js build passed after the registration navigation-race fix.
- Local demo restart retained the same Goa group ID, five expenses and four members.
- Docker Compose configuration validates. The Docker daemon is not running, so Docker container startup itself was not verified; the app was tested with a real local MongoDB replica set instead.

## Design evidence and limits

The image concept informed the implemented ledger. Impeccable's mechanical detector returned no findings. A fresh reviewer found no material visual defects in the supplied screenshots: topology, rounded sans typography, neutral surfaces, teal controls and responsive adaptations were coherent. The canonical token/component documentation and sidecar were finalized by a separate documenter.

The stricter Impeccable comp-build workflow was not completed. Its seed provenance is recorded honestly; no separate visual-option approval was obtained. A raw comparison reports similarity around 0.70, not a pixel-fidelity pass. The automated spec/build gates remain open, and no exact image-match or complete Impeccable workflow certification is claimed. These process limits are distinct from the passed functional tests and qualitative screenshot review.

No application was published and no paid infrastructure was created. AI and MCP are future milestones. Demo data is synthetic, persistent locally, and not isolated per visitor.
