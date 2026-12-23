# Backend Migration Roadmap — Siena PO Feeding Dashboard

Self-contained architecture, schema, API contract, GCP setup, and phased checklist for graduating from Google Sheets + Google Forms to a Cloud Run + PostgreSQL backend in this monorepo.

---

## 1. Why We Are Graduating & Architectural Overview

At ~8 feeds/day (~3,000 rows/year), data volume is tiny. We are graduating to eliminate **spreadsheet/form product friction**:

- Blind `no-cors` Google Form POSTs + 1.4s verification polling + external `Edit URL` Apps Script trigger (no native in-app edit or delete).
- Multi-device state drift (`weight`, `overnight plan`, `bottle tares`, and `dismissed warnings` trapped in `localStorage`).
- Fragile read-time carry-forward reconstruction and implicit carry-over bottle linking on every full-sheet download.
- Single current weight instead of a historical `weight_logs` time series.
- Preparing the foundation for real auth (parents read/write) + revocable read-only share links (care team).

### Target Architecture (Fast, Cheap, Standard Postgres)

- **Phases 1–2 (Backend + Postgres + Importer):**
  - Deploy a single **Cloud Run** REST API (`apps/api`, Node.js 24 / TypeScript / Hono / `pg` / Zod, scale-to-zero, 256Mi) with CORS configured for `https://djdapz.github.io` and `http://localhost:*`.
  - Reuse the existing **GCP Cloud SQL PostgreSQL** instance (`CREATE DATABASE siena_po;`) using plain **standard PostgreSQL 14+** SQL so moving later to Neon/Supabase is a simple `pg_dump` / `pg_restore`.
  - Manage schema changes with **Flyway Community Edition** (`migrations/V1__init_schema.sql`, `V2__seed_siena.sql`, ...).
  - Deploy via **GitHub Actions** using 9 repository secrets.
- **Phase 3 (Modern Frontend Rewrite — `apps/web`, No Tailwind):**
  - Build `apps/web` with **Vite + React 19 + TypeScript + TanStack Query + Chart.js**, reusing the existing Nordic-Clinical `styles.css` tokens directly (**zero Tailwind**), importing shared clinical math and Zod schemas from `@po/shared`, and omitting dream-feed features.
  - Keep root static files (`index.html`, `log.html`, `app.js`, `log.js`, `styles.css`) untouched until cutover.
  - Add a Playwright mobile (`390×844`) full-stack E2E suite exercising real `apps/web` ↔ `apps/api` ↔ Docker Postgres 16.
- **Phase 4 (Material Design Migration — No Tailwind):**
  - Replace custom CSS primitives and controls in `apps/web` with **Material Design (MUI v6+ / Material Design 3)** theme, light/dark palette, mobile bottom sheets/dialogs/snackbars, and touch-friendly inputs — keeping the exact same Playwright E2E suite green.
- **Phase 5 (Production Cutover, Auth & Ops Hardening):**
  - Deploy Cloud Run + run live Sheet import & parity check, switch GitHub Pages to publish `apps/web/dist`.
  - Add Google Sign-In allowlist for parents + revocable read-only share tokens (`/s/<token>`) for Siena's care team (`child_members`, `share_tokens`).
  - Optionally add **Firebase Hosting** in front of Cloud Run for same-origin `/api/**` rewrites (`HttpOnly` cookies, single custom domain, PR preview channels).
  - Scheduled weekly backup dump to a private GCS bucket.

---

## 2. Explicit Scope Decisions

| Topic | Decision |
|---|---|
| Repository structure | **Monorepo** using `npm workspaces` (`packages/*`, `apps/*`). No Turborepo/Nx overhead needed at this size. |
| Frontend hosting (Phases 1–3) | Stay on **GitHub Pages** to isolate the Sheets → Postgres cutover. Revisit Firebase Hosting when adding auth/cookies. |
| Database | Existing **GCP Cloud SQL PostgreSQL** (`siena_po`). Stick strictly to standard Postgres 14+ (built-in `gen_random_uuid()`, no Cloud-SQL-only extensions). |
| Migrations | **Flyway** (`migrations/V{n}__{description}.sql`), run before Cloud Run deploy in CI/CD. |
| Dream Feed (`9A–12A` 10 oz threshold) | **Excluded** from DB schema and new backend/shared package. Strip from legacy UI in its own small, isolated PR. |
| `extra_emesis_unfortified_ml` / `extra_emesis_fortified_ml` | **Excluded** from DB schema. These are archival UI "what-if" sliders; keep them in `localStorage`. |
| Personal vs. shared settings | Clinical/household data (`children`, `feeds`, `weight_logs`, `bottle_tares`, `dismissed_warnings`) sync in Postgres. Personal UI prefs (`theme`, `mL`/`oz` display unit, archival extra-emesis sliders) stay in `localStorage`. |
| Auth | **Deferred to Phase 5** (keep nullable `created_by` / `updated_by` columns ready on `feeds` and `weight_logs`). |
| Styling | Reuse existing Calm Nordic-Clinical CSS tokens (`apps/web/src/styles/base.css`) in Phase 3, then migrate to **Material Design (MUI / Material Design 3)** in Phase 4. **No Tailwind.** |

---

## 3. Monorepo Directory Layout

```text
po-dashboard/
├── index.html, log.html, styles.css, app.js, log.js   # Existing live GH Pages site (untouched in Phases 1–2)
├── tests/dashboard.test.js                            # Existing 40-test legacy suite (untouched)
├── docs/
│   └── BACKEND_MIGRATION_ROADMAP.md                   # This file
├── migrations/                                        # Flyway versioned SQL
│   ├── V1__init_schema.sql
│   └── V2__seed_siena.sql
├── packages/
│   └── shared/                                        # @po/shared — Zod schemas, TS types, clinical math
│       ├── package.json
│       ├── tsconfig.json
│       ├── src/
│       │   ├── index.ts
│       │   ├── schemas.ts
│       │   └── clinical.ts
│       └── tests/clinical.test.ts
├── apps/
│   ├── api/                                           # @po/api — Hono + Node/TS + pg -> Cloud Run
│   │   ├── Dockerfile
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── src/
│   │   │   ├── index.ts
│   │   │   ├── app.ts
│   │   │   ├── config.ts
│   │   │   ├── db.ts
│   │   │   ├── csv.ts
│   │   │   └── repositories/poRepository.ts
│   │   ├── tests/
│   │   │   ├── inMemoryRepository.ts
│   │   │   └── api.test.ts
│   │   └── tests-integration/
│   │       └── pg.integration.test.ts                 # Real Hono HTTP -> Postgres + importer/parity stack suite
│   └── web/                                           # Phase 4: Vite + React 19 + TS + TanStack Query + Chart.js
├── scripts/
│   ├── save-edit-urls.gs                              # Legacy Google Apps Script trigger
│   ├── lib/sheetAdapter.mjs                           # Reuses app.js processRows() in VM sandbox
│   ├── import-sheet.mjs                               # Idempotent Sheet -> Postgres backfill (--dry-run supported)
│   ├── verify-parity.mjs                              # Compares Sheet daily totals vs API or Postgres
│   └── tests/sheet-parity.test.mjs                    # Fixture parity tests (0.00 discrepancy)
├── .github/workflows/
│   └── ci.yml                                         # Unified pipeline: 1. Test & Verify -> 2. Build -> 3. Migrate & Deploy
├── docker-compose.yml                                 # Local Postgres 16 + Flyway 11
├── tsconfig.base.json
├── .dockerignore
├── .env.example
└── package.json                                       # npm workspaces root
```

---

## 4. Complete PostgreSQL Schema (`migrations/V1__init_schema.sql`)

```sql
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE children (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                        TEXT NOT NULL UNIQUE,
  name                        TEXT NOT NULL,
  dob                         DATE NOT NULL,
  timezone                    TEXT NOT NULL DEFAULT 'America/Chicago',
  day_start_hour              SMALLINT NOT NULL DEFAULT 7
                              CHECK (day_start_hour BETWEEN 0 AND 23),

  -- Clinical targets & plan
  nicu_daily_goal_ml          NUMERIC(6,2) NOT NULL DEFAULT 800
                              CHECK (nicu_daily_goal_ml > 0),
  overnight_feeds_planned     SMALLINT NOT NULL DEFAULT 2
                              CHECK (overnight_feeds_planned IN (0, 1, 2)),

  -- Logging defaults (replaces sheet carry-forward + po-log-defaults)
  default_bottle_ml           NUMERIC(6,2) NOT NULL DEFAULT 100
                              CHECK (default_bottle_ml >= 0),
  default_leftover_action     TEXT NOT NULL DEFAULT 'discarded'
                              CHECK (default_leftover_action IN ('tubed', 'discarded')),
  default_fortification_kcal  SMALLINT
                              CHECK (default_fortification_kcal IS NULL
                                     OR default_fortification_kcal BETWEEN 15 AND 35),
  default_bottle_type         TEXT,
  default_nipple_type         TEXT,

  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE feeds (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  child_id                    UUID NOT NULL REFERENCES children(id) ON DELETE CASCADE,

  -- Timing & 7:00 AM feeding cycle alignment
  started_at                  TIMESTAMPTZ NOT NULL,
  started_at_inferred         BOOLEAN NOT NULL DEFAULT FALSE,
  cycle_date                  DATE NOT NULL,
  legacy_slot_code            SMALLINT
                              CHECK (legacy_slot_code IS NULL
                                     OR legacy_slot_code BETWEEN 1 AND 8),

  -- Volumes (always stored canonically in mL)
  bottle_ml                   NUMERIC(6,2) NOT NULL CHECK (bottle_ml >= 0),
  not_finished_ml             NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (not_finished_ml >= 0),
  leftover_action             TEXT
                              CHECK (leftover_action IS NULL
                                     OR leftover_action IN ('tubed', 'discarded', 'carry_over')),
  emesis_ml                   NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (emesis_ml >= 0),

  -- Explicit carry-over linking
  parent_feed_id              UUID REFERENCES feeds(id) ON DELETE SET NULL,
  used_carryover              BOOLEAN,
  carryover_used_ml           NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (carryover_used_ml >= 0),
  carryover_expired_override  BOOLEAN NOT NULL DEFAULT FALSE,

  -- Materialized per-feed clinical attributes (no read-time carry-forward)
  fortification_kcal          SMALLINT
                              CHECK (fortification_kcal IS NULL
                                     OR fortification_kcal BETWEEN 15 AND 35),
  bottle_type                 TEXT,
  nipple_type                 TEXT,
  additions                   TEXT[] NOT NULL DEFAULT '{}',
  note                        TEXT,

  -- Audit, soft-delete (1-tap Undo), idempotent import, future auth
  logged_at                   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at                  TIMESTAMPTZ,
  legacy_sheet_row            INT,
  created_by                  TEXT,
  updated_by                  TEXT,

  CONSTRAINT feeds_no_self_parent CHECK (parent_feed_id IS NULL OR parent_feed_id <> id),
  CONSTRAINT feeds_carryover_le_bottle CHECK (carryover_used_ml <= bottle_ml)
);

CREATE INDEX idx_feeds_child_cycle
  ON feeds (child_id, cycle_date DESC, started_at ASC)
  WHERE deleted_at IS NULL;

CREATE INDEX idx_feeds_child_started
  ON feeds (child_id, started_at DESC, logged_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX idx_feeds_parent
  ON feeds (parent_feed_id)
  WHERE parent_feed_id IS NOT NULL AND deleted_at IS NULL;

CREATE UNIQUE INDEX idx_feeds_legacy_row
  ON feeds (child_id, legacy_sheet_row)
  WHERE legacy_sheet_row IS NOT NULL;

CREATE TABLE weight_logs (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  child_id                    UUID NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  measured_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  weight_grams                INT NOT NULL CHECK (weight_grams BETWEEN 500 AND 30000),
  source                      TEXT,
  note                        TEXT,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at                  TIMESTAMPTZ,
  created_by                  TEXT
);

CREATE INDEX idx_weight_logs_child_measured
  ON weight_logs (child_id, measured_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE bottle_tares (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  child_id                    UUID NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  label                       TEXT NOT NULL,
  tare_grams                  NUMERIC(6,2) NOT NULL CHECK (tare_grams > 0),
  sort_order                  SMALLINT NOT NULL DEFAULT 0,
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (child_id, label)
);

CREATE TABLE dismissed_warnings (
  child_id                    UUID NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  warning_key                 TEXT NOT NULL,
  dismissed_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (child_id, warning_key)
);

CREATE TRIGGER trg_children_updated_at
  BEFORE UPDATE ON children FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_feeds_updated_at
  BEFORE UPDATE ON feeds FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_bottle_tares_updated_at
  BEFORE UPDATE ON bottle_tares FOR EACH ROW EXECUTE FUNCTION set_updated_at();
```

**Schema invariants:**
- No `CHECK (not_finished_ml <= bottle_ml)` at the DB level so quirky historical sheet rows never break imports (enforce in API/UI if desired).
- Derived metrics (`amountPO`, `amountDigested`, `pctPO`, `digestedKcal`, etc.) are computed deterministically by `@po/shared` rather than stored.
- `cycle_date` **is** stored for fast range indexing and explicit edge-case day assignment around 7:00 AM.
- Future Phase 5 auth only adds `child_members (child_id, email, role)` and `share_tokens (token_hash, child_id, label, revoked_at)` — zero changes to existing tables.

---

## 5. REST API Contract (`apps/api`)

All endpoints return JSON (except `GET /api/export.csv`). Validation errors return `400`, missing resources `404`, unexpected errors `500`.

| Method & Path | Query / Body | Response | Notes |
|---|---|---|---|
| `GET /api/health` | — | `200 { ok: true, db: "ok" }` | Runs `SELECT 1` (returns `503` if DB unreachable). |
| `GET /api/bootstrap` | — | `200 { child, latestWeight, weights, bottleTares, dismissedWarnings }` | Single initial call for app startup. |
| `GET /api/feeds` | `?days=7\|14\|30\|all` (default `all`) | `200 { childSlug, range, feeds, daily }` | Computes metrics & carry-over chains via `@po/shared` across all active feeds, then slices response window cleanly so boundary carry-overs stay accurate. |
| `POST /api/feeds` | `CreateFeedInput` (optional client UUID `id`, `updateDefaults` default `true`) | `201 { feed, created: true }` or `200 { feed, created: false }` | Idempotent on `id`. Runs in a single transaction: inserts feed and updates `children.default_*` (`default_bottle_ml` skipped when `usedCarryover === true`; `default_leftover_action` skipped when `leftoverAction === 'carry_over'`). |
| `PATCH /api/feeds/:id` | `UpdateFeedInput` | `200 { feed }` | Recomputes `cycleDate` if `startedAt` changed and `cycleDate` omitted. |
| `DELETE /api/feeds/:id` | — | `200 { feed }` | Soft-delete (`deleted_at = NOW()`). |
| `POST /api/feeds/:id/restore` | — | `200 { feed }` | Clears `deleted_at` (powers 1-tap Undo). |
| `GET /api/weights` | — | `200 { weights }` | Ordered `measured_at DESC`. |
| `POST /api/weights` | `CreateWeightInput` | `201 { weight }` | Logs a historical weight entry in grams. |
| `DELETE /api/weights/:id` | — | `200 { weight }` | Soft-deletes a weight entry. |
| `PATCH /api/settings` | `UpdateSettingsInput` | `200 { child }` | Updates `nicuDailyGoalMl`, `overnightFeedsPlanned`, and/or `default*` fields. |
| `PUT /api/bottle-tares` | `{ tares: [{ label, tareGrams, sortOrder? }] }` | `200 { bottleTares }` | Replaces child's tare list atomically inside a transaction. |
| `PUT /api/dismissed-warnings/:key` | — | `200 { key, dismissed: true }` | Idempotent upsert. |
| `DELETE /api/dismissed-warnings/:key` | — | `200 { key, dismissed: false }` | Un-dismisses a single warning. |
| `DELETE /api/dismissed-warnings` | — | `200 { cleared: true }` | Restores all dismissed warnings. |
| `GET /api/export.csv` | — | `200 text/csv` | RFC-4180 export of all active feeds + computed metrics. |

---

## 6. Clinical & Parity Invariants

Every calculation in `@po/shared/src/clinical.ts` matches `app.js` `processRows()`:

1. **7:00 AM Cycle (`America/Chicago`):** Each feeding day runs `07:00 → 06:59` local time the following morning. Wall-clock timestamps convert via `Intl.DateTimeFormat` (DST-safe, host-timezone-independent).
2. **Per-feed volumes (canonical `mL`):**
   - `amountCarriedOver = leftoverAction === 'carry_over' ? notFinishedMl : 0`
   - `amountDiscarded = leftoverAction === 'discarded' ? notFinishedMl : 0`
   - `amountTubed = (!isCarryOver && !isDiscarded) ? notFinishedMl : 0`
   - `amountEffectiveBottle = Math.max(0, bottleMl - amountCarriedOver)`
   - `amountPO = bottleMl - notFinishedMl`
   - `pctPO = amountEffectiveBottle > 0 ? amountPO / amountEffectiveBottle : null`
   - `amountEntered = Math.max(0, amountEffectiveBottle - amountDiscarded)`
   - `amountDigested = Math.max(0, amountEffectiveBottle - amountDiscarded - emesisMl)` (tubed leftovers enter the stomach and are **never** subtracted; discarded milk is **never** subtracted twice).
   - Proportional split: `digestedPO = amountDigested * (max(0, amountPO) / amountEntered)`, `digestedTubed = amountDigested - digestedPO`.
3. **Carry-over chain & expiration reclassification:**
   - Consumed if linked explicitly via `parentFeedId` OR (legacy `parentFeedId === null`) `usedCarryover === true`, or blank historical row within 2h (`2h 30m` grace for exact-volume leftover-only continuations) and `bottleMl >= prev.amountCarriedOver`.
   - If NOT consumed (`usedCarryover === false` or expired), retroactively reclassify `prev`: `carryOverUnused = true`, `amountDiscarded += prev.amountCarriedOver`, `amountCarriedOver = 0`, `amountEffectiveBottle = prev.bottleMl`, recompute `pctPO`, `amountEntered`, `amountDigested`, `digestedPO`, `digestedTubed`, and `digestedKcal`.
4. **Fortification & calories:**
   - `None`/`Unfortified`/`No`/`Plain`/`0` → `20 kcal/oz`; numeric `15–35` → that value; blank/unknown → `null` (never defaulted).
   - `digestedKcal = amountDigested * (fortificationKcal / 29.5735)`.
5. **Additions vs. prose notes:** Legacy `Additions` strings with length `<= 48`, no `[.!?:\\n]`, and `<= 8` words split on commas into tag chips; longer prose appends to `note`.
6. **AAP age/weight intake guidelines:** `0–3 mo` (100–120 kcal/kg, 140–160 mL/kg), `3–6 mo` (90–110, 130–150), `6–9 mo` (80–100, 110–140), `9–12 mo` (80–95, 100–125), `12+ mo` (75–95, 90–115).

---

## 7. GCP One-Time Setup & GitHub Actions Secrets

### One-Time GCP Setup (~5 minutes)
1. On the existing Cloud SQL Postgres instance:
   - Create database `siena_po`.
   - Create user `siena_po_app` with a strong password and full privileges on `siena_po` (`GRANT ALL ON SCHEMA public TO siena_po_app;` on Postgres 15+).
2. Enable APIs:
   - `run.googleapis.com` (Cloud Run)
   - `artifactregistry.googleapis.com` (Artifact Registry)
   - `sqladmin.googleapis.com` (Cloud SQL Admin)
3. Create an Artifact Registry Docker repo in the **same region** as Cloud SQL (e.g., `po-dashboard` in `us-central1`). Optional cleanup policy: keep last 5 images (~$0.05/mo).
4. Create deploy Service Account `github-deployer@<project>.iam.gserviceaccount.com` with IAM roles:
   - `roles/run.admin`
   - `roles/iam.serviceAccountUser`
   - `roles/artifactregistry.writer`
   - `roles/cloudsql.client`
   - Generate JSON key for `GCP_SA_KEY`.
   - Ensure the Cloud Run runtime service account also has `roles/cloudsql.client`.

> **Networking note for Flyway in GitHub Actions:**
> - **Public IP enabled (default in `.github/workflows/ci.yml`):** Starts `cloud-sql-proxy` v2 inside the workflow using `GCP_SA_KEY` and runs `flyway/flyway:11 migrate` over `127.0.0.1:5432`.
> - **Private-IP only:** Replace the proxy+Flyway steps with a tiny Cloud Run Job (`migrate-db`) attached to the VPC/Cloud SQL socket, and run `gcloud run jobs execute migrate-db --wait` before `gcloud run deploy`.

### Exact 9 GitHub Actions Repository Secrets

Add under **GitHub Repo → Settings → Secrets and variables → Actions → Repository secrets**:

| Secret Name | Example / Description |
|---|---|
| `GCP_SA_KEY` | Full JSON key contents for `github-deployer` service account |
| `GCP_PROJECT_ID` | e.g. `my-gcp-project-123` |
| `GCP_REGION` | e.g. `us-central1` *(match Cloud SQL region)* |
| `GCP_AR_REPO` | e.g. `po-dashboard` *(Artifact Registry Docker repo name)* |
| `CLOUD_SQL_INSTANCE` | `project:region:instance-name` *(Cloud SQL connection name)* |
| `CLOUD_RUN_SERVICE` | `po-dashboard-api` |
| `DB_NAME` | `siena_po` |
| `DB_USER` | `siena_po_app` |
| `DB_PASSWORD` | Password for `siena_po_app` |

---

## 8. Phased Checklist

### Phase 0 — Prep
- [ ] Optional isolated PR: strip dream-feed UI/logic from legacy `app.js` / `log.js` / `index.html` / `tests/dashboard.test.js`.
- [x] Complete one-time GCP setup & confirm Cloud SQL Public IP vs. Private-IP only.
- [x] Populate the 9 GitHub Actions secrets above.

### Phase 1 — Monorepo, Schema, API & CI/CD
- [x] Monorepo `npm workspaces` setup (`package.json`, `tsconfig.base.json`, `.gitignore`, `.dockerignore`) leaving legacy site untouched.
- [x] Flyway migrations `migrations/V1__init_schema.sql` and `migrations/V2__seed_siena.sql` (no dream feed, no `extra_emesis_*`).
- [x] Local dev stack (`docker-compose.yml` with Postgres 16 + Flyway 11, `.env.example`).
- [x] `packages/shared` (`@po/shared`): Zod schemas, TS types, DST-safe 7 AM cycle helpers, clinical math, unit tests.
- [x] `apps/api` (`@po/api`): Hono + `pg` REST API, Cloud SQL socket + local `DATABASE_URL`, `Dockerfile`, full API test suite.
- [x] Real API → Postgres stack integration tests (`apps/api/tests-integration/pg.integration.test.ts`), runnable via `npm run test:stack` / `DATABASE_URL=... npm run test:integration` and wired into CI after Flyway.
- [x] GitHub Actions unified pipeline (`.github/workflows/ci.yml`: `verify` → `build` → `deploy` → `deploy_web`).
- [x] Run local `docker compose up` / verify migrations against live local Postgres container (Postgres 16.16 + Flyway v2 + all 4 integration tests passing).
- [x] Push branch, open PR, merge to `main`, confirm green Cloud Run deploy & `GET /api/health`.

### Phase 2 — Historical Sheet Importer & Parity Verification
- [x] `scripts/lib/sheetAdapter.mjs` reusing `app.js` `parseCSV` + `processRows` in VM sandbox.
- [x] `scripts/import-sheet.mjs` (`--dry-run` + idempotent Postgres import keyed by `legacy_sheet_row`).
- [x] `scripts/verify-parity.mjs` comparing Sheet daily totals vs. API or Postgres.
- [x] `scripts/tests/sheet-parity.test.mjs` verifying 0.00 discrepancy on multi-day/backfill/carry-over/expiry/fortification fixtures.
- [ ] Run live import against Cloud SQL (`DATABASE_URL=... node scripts/import-sheet.mjs`) and confirm `scripts/verify-parity.mjs --api-url <cloud-run-url>` exits `0`.

### Phase 3 — Modern Frontend Rewrite (`apps/web` — Vite + React 19 + TS + TanStack Query + Chart.js, No Tailwind)
- [x] Scaffold `apps/web` alongside untouched root static site (`index.html`, `log.html`, `app.js`, `log.js`, `styles.css`).
- [x] Reuse existing Nordic-Clinical CSS tokens verbatim (zero Tailwind) + clean modal/toast additions.
- [x] Build `DashboardPage` (Hero KPI + collapsible Weight history & Overnight Plan, `Today's Feeds` with carry-over chains & Edit/Delete/Undo, `Daily Intake vs. Goal` + `Emesis & % Held Down` charts, 5-column sortable summary table without `9A–12A`, quiet `Log Check` warnings).
- [x] Build `LogFeedPage` (volumetric `mL | oz`, 1-tap feed timer, opt-in carry-over + 2h guard, optional `Scale (g)` leftover calculator synced to Postgres `bottle_tares`, Time Started presets + slider, additions/note, sticky defaults, client UUID idempotency, `Recent Feeds` with Edit/Delete/Undo).
- [x] Add Playwright mobile (`390×844`) full-stack E2E suite (`e2e/app.spec.ts`) using accessible roles/labels against real `apps/web` ↔ `apps/api` ↔ Postgres 16 (5/5 passing).
- [x] Add `apps/web/public/log.html` redirect (`./#/log`) and fold GitHub Pages web deploy into `.github/workflows/ci.yml` as Stage 4 (`deploy_web`), replacing standalone `deploy-web.yml`.

### Phase 4 — Material Design UI Migration (MUI / Material Design 3, No Tailwind)
- [ ] Install `@mui/material`, `@mui/icons-material`, `@emotion/react`, `@emotion/styled`.
- [ ] Define Material 3 light/dark theme tokens mapping Siena's calm teal/green/amber/danger palette and typography.
- [ ] Replace custom CSS primitives, modals, segmented toggles, cards, chips, inputs, sliders, and Undo toast with MUI components (mobile bottom sheets / dialogs / Snackbars / touch-friendly controls).
- [ ] Verify the exact same Phase 3 Playwright mobile E2E suite stays green with zero regressions.

### Phase 5 — Production Cutover, Auth & Ops Hardening
- [x] Switch GitHub Pages workflow to publish `apps/web/dist` (one-time in GitHub UI: Settings → Pages → Source → `GitHub Actions`).
- [ ] Add `child_members` & `share_tokens` tables via Flyway `V3__auth_and_shares.sql`.
- [ ] Firebase Auth (Google Sign-In allowlist for parents) + revocable read-only share links for care team.
- [ ] Optional Firebase Hosting in front of Cloud Run for same-origin `/api/**` `HttpOnly` cookies and PR preview channels.
- [ ] Weekly scheduled backup dump (`pg_dump` / JSON / CSV) to private GCS bucket.
