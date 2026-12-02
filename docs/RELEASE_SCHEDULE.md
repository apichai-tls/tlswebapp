# Release Schedule & Pending Production Pushes

## Scheduled for 2026-12-01 (01/12/2026) — Telegram 2FA & Forgot Password
- **Status:** Committed locally on `feature/multi-brand-crm` (waiting for **01/12/2026** push to `main` after final user confirmation)
- **Source Branch:** `feature/multi-brand-crm`
- **Target Branch:** `origin/main`
- **Commits:**
  - `b78f427` — `feat(auth,telegram): add Telegram 2FA for all staff and Telegram OTP forgot-password recovery`
  - `9c73943` — `feat(auth,mobile): add tg:// direct app link and copy-link fallback on Telegram 2FA binding screen`
- **Telegram Auth Bot:** `@thatlaundryshop_auth_bot`
- **User Guides (TH & EN):** `docs/guides/TLS_Telegram_2FA_Guide_*`

### Pre-Push Verification Checklist (Before Pushing to `main`)
1. Run `npx tsc --noEmit` and confirm 0 errors (ensure any unrelated working-tree errors such as `src/app/api/petty-cash/ocr/route.ts` are resolved or excluded).
2. Confirm explicit user approval in chat before running `git push`.

### Post-Deploy Production Checklist (On `app.thatlaundryshop.com`)
1. Sign in as Admin → **Settings → System → Telegram 2FA & Forgot Password**.
2. Paste `@thatlaundryshop_auth_bot` Token → **Test Bot** → **Save Telegram 2FA Settings** (keep master switch OFF).
3. Click **Register Prod Webhook** once (`https://app.thatlaundryshop.com/api/webhooks/telegram-auth`).
4. Link Admin's own Telegram first (`✔ Linked`).
5. Enable master switch (**Require 2FA for All Staff** + **Auto-Bind on Login** + **Trust Device 30 days**) → **Save**.
6. Once all staff show `Linked` (`X / Y Staff Linked`), uncheck **Auto-Bind on Login** to prevent unauthorized onboarding.
7. Verify `TLS_SESSION_SECRET` is configured in Cloud Run Production environment variables.
