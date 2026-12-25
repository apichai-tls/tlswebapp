# Backlog: Mandatory Open Shift & Submit Daily Sale

> **Status:** Paused / Deferred (2026-12-25)  
> **Reminder:** Proactively remind the user to resume this design discussion **immediately after the next push of other work to `origin/main`**.

---

## 1. Confirmed Requirements (Agreed with User)

1. **Manager-Only Mandatory Blocking Open Shift Popup:**
   - Applies to role `manager` only (Admin / Superadmin / Accounting / CSO / Rider are not blocked).
   - After login, if no active shift exists for today, show a blocking popup requiring starting cash entry before any web functionality can be used (with a Logout option).
2. **Replaces Separate Daily Branch Picker Popup:**
   - Multi-branch managers (e.g., BKK `Arthid`, `Titinan` with access to `PK` and `15SR`) pick their working branch (`PK` / `15SR`) **directly inside the Open Shift popup** (no double popup).
   - Single-branch managers (`15SR` `Sakaoduen`, `PTY` `Chanokkarn` / `Ekachai`) auto-lock their branch and only enter starting cash.
3. **Shared Active Branch Shift:**
   - If another manager at the same branch already opened today's shift (e.g., `Chanokkarn` opened `Pattaya`, then `Ekachai` logs in later), join and continue working under that active shift without reopening.
4. **Stale Prior-Day Shift Guard:**
   - If an unclosed shift exists from a previous day, force closing yesterday's shift first before opening today's shift.
5. **Shift Structure by Branch:**
   - `15SR` and `Pattaya (PTY)`: **1 Shift / day** (`combined` or single branch shift).
   - `PK (Phattanakarn)`: **2 Shifts / day** (`PK Walk-In (POS)` + `BKK Online (COD)`).
   - **Proposed Approach 1:** Single Open Shift popup when `PK` is selected with **2 starting cash inputs** (Walk-In float + Online COD float, default `0`), creating 2 paired `CashierShift` rows (`shiftType: "pos"` and `"online"`) in one click. Can be closed independently or together.
6. **Tie Closing Shift to `Submit Daily Sale`:**
   - Add a `Submit Daily Sale` button inside `DailySaleDialog` (`src/components/daily-sale-dialog.tsx`) as the single source of truth for closing shifts.
   - Align `closeShiftAction` (`src/actions/db.ts`) expected-cash math with `DailySaleDialog` 100%:
     - Include Cash Top-Ups
     - Include BKK Online jobs under `PK` Online shift
     - Exclude Corporate customers & `cancel` / `cancelled` jobs
     - Deduct Cash Refunds
   - Consider adding `shiftType` (`"pos" | "online" | "combined"`), `closedByName`, and `summarySnapshotJson` columns on `CashierShift`.

---

## 2. Open Questions (To Resume After Next Push to `main`)

1. **Red Alert Backlog (`ยังไม่กด Shop Paid`) When Clicking `Submit Daily Sale`:**
   - **(A)** Warn clearly + require a confirmation reason before allowing shift close *(recommended — allows carrying over genuine unpaid/pending transfers as Delay)*
   - **(B)** Hard-block Submit until red alert count is `0`
2. **After All Today's Shifts Are Closed (Post-Submit Lock):**
   - **(A)** Show a locked "Today's shift closed" summary screen with **Print Report** and **Logout** only
   - **(B)** Allow read-only browsing & printing, but lock Create Job / Pay actions
3. **Print Report & Telegram Notification:**
   - Should the Print Report add a cash reconciliation block (**Starting Cash / Cash Sales / Cash Refunds / Expected Cash / Actual Cash / Shortage-Overage**) and send a closing summary to **Telegram** on Submit?

---

## 3. Relevant Files (For Context When Resuming)
- `prisma/schema.prisma` (`model CashierShift`)
- `src/actions/db.ts` (`openShiftAction`, `closeShiftAction`, `getOpenShiftsAction`)
- `src/components/daily-branch-picker-modal.tsx`
- `src/components/daily-sale-dialog.tsx`
- `src/components/admin-pos.tsx` (`CloseShiftDialog`)
- `src/components/admin-all-jobs.tsx`
