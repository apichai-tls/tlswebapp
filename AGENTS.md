<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Development Branch Rule
- The primary active development branch is eature/multi-brand-crm. All ongoing feature work (including CRM, multi-brand, corporate pricing, POS integrations, customer coupons, and settings) must be done on the eature/multi-brand-crm branch.
- When ready for production deployment, changes from eature/multi-brand-crm are merged into main and pushed to origin/main.

# Localhost-First & Explicit Git Push Approval Rule
- Any changes whatsoever must be implemented, tested, and verified on localhost first.
- Do NOT run git push (neither to origin/feature/multi-brand-crm nor to origin/main) unless the user explicitly reviews and approves the push in chat.

# Playwright Test Execution Rule
- Do NOT run Playwright or E2E tests automatically after UI or layout modifications unless explicitly requested by the user.

# Scheduled Releases
- **2026-12-01 (01/12/2026):** Telegram 2FA & Forgot Password commits `b78f427` and `9c73943` on `feature/multi-brand-crm` are scheduled to be pushed to `origin/main` (details and checklist in `docs/RELEASE_SCHEDULE.md`). Still requires explicit user confirmation in chat before running `git push`.

# Saved Technical Notes (Future Backlog)
- **WhatsApp `smb_message_echoes` (Meta Developer Dashboard):** Saved checklist and verification steps in `docs/WHATSAPP_SMB_MESSAGE_ECHOES.md` for enabling 24/7 WA Web/App outbound reply sync via Meta Webhook without requiring Cloud Run `--no-cpu-throttling` (deferred until user asks to do it).
- **Corporate Free Delivery & INV Versioning:** Saved feasibility and implementation notes in `docs/BACKLOG_CORP_FREE_DELIVERY_AND_INV.md` covering (1) Corp CRM `Free Delivery` auto-check on Create Job/Auto-Recurring, (2) preserving the first INV issue date across revisions (`rev1+`), and (3) keeping only the latest INV revision while removing prior INV versions (deferred until user asks to do it).
- **Mandatory Open Shift & Submit Daily Sale (Remind After Next Push to `main`):** Saved agreed decisions and 3 open design questions in `docs/BACKLOG_OPEN_SHIFT_AND_SUBMIT_DAILY_SALE.md` (Manager mandatory Open Shift replacing branch picker, PK 2-shift Walk-In + Online, and `Submit Daily Sale` closing shift). **REMINDER:** Proactively remind the user to resume this discussion immediately after the next push of other work to `origin/main`.