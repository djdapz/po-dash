#!/usr/bin/env node
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { computeFeedAndDailyMetrics } from '../packages/shared/dist/index.js';
import {
  compareDailyParity,
  LIVE_SHEET_CSV_URL,
  parseSheetCsvViaAppJs,
} from './lib/sheetAdapter.mjs';

const require = createRequire(import.meta.url);

function parseArgs(argv) {
  const args = {
    csvPath: null,
    apiUrl: null,
    useDb: false,
    childSlug: 'siena',
    tolerance: 0.05,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--csv' && argv[i + 1]) args.csvPath = argv[++i];
    else if (a === '--api-url' && argv[i + 1]) args.apiUrl = argv[++i].replace(/\/+$/, '');
    else if (a === '--db') args.useDb = true;
    else if (a === '--child-slug' && argv[i + 1]) args.childSlug = argv[++i];
    else if (a === '--tolerance' && argv[i + 1]) args.tolerance = Number(argv[++i]);
    else if (a === '--help' || a === '-h') {
      console.log(
        'Usage: node scripts/verify-parity.mjs [--csv <file>] (--api-url <url> | --db) [--child-slug siena]'
      );
      process.exit(0);
    }
  }
  return args;
}

async function loadCsvText(csvPath) {
  if (csvPath) return fs.readFileSync(csvPath, 'utf8');
  const res = await fetch(LIVE_SHEET_CSV_URL);
  if (!res.ok) throw new Error(`Failed to fetch Google Sheet CSV: HTTP ${res.status}`);
  return res.text();
}

async function loadDbDailyViaPostgres(childSlug) {
  const pg = require('pg');
  pg.types.setTypeParser(1082, (v) => v);
  const pool = process.env.DATABASE_URL
    ? new pg.Pool({ connectionString: process.env.DATABASE_URL })
    : process.env.DB_HOST
      ? new pg.Pool({
          host: process.env.DB_HOST,
          port: Number(process.env.DB_PORT ?? '5432'),
          database: process.env.DB_NAME ?? 'siena_po',
          user: process.env.DB_USER ?? 'siena_po_app',
          password: process.env.DB_PASSWORD ?? '',
        })
      : new pg.Pool({
          host: `/cloudsql/${process.env.CLOUD_SQL_INSTANCE}`,
          database: process.env.DB_NAME ?? 'siena_po',
          user: process.env.DB_USER ?? 'siena_po_app',
          password: process.env.DB_PASSWORD ?? '',
        });

  try {
    const childRes = await pool.query('SELECT id FROM children WHERE slug = $1 LIMIT 1', [
      childSlug,
    ]);
    if (!childRes.rows[0]) throw new Error(`Child slug "${childSlug}" not found.`);
    const res = await pool.query(
      'SELECT * FROM feeds WHERE child_id = $1 AND deleted_at IS NULL',
      [childRes.rows[0].id]
    );
    const records = res.rows.map((r) => ({
      id: String(r.id),
      childId: String(r.child_id),
      startedAt: new Date(r.started_at).toISOString(),
      startedAtInferred: Boolean(r.started_at_inferred),
      cycleDate: String(r.cycle_date),
      legacySlotCode: r.legacy_slot_code === null ? null : Number(r.legacy_slot_code),
      bottleMl: Number(r.bottle_ml),
      notFinishedMl: Number(r.not_finished_ml),
      leftoverAction: r.leftover_action === null ? null : String(r.leftover_action),
      emesisMl: Number(r.emesis_ml),
      parentFeedId: r.parent_feed_id === null ? null : String(r.parent_feed_id),
      usedCarryover: r.used_carryover === null ? null : Boolean(r.used_carryover),
      carryoverUsedMl: Number(r.carryover_used_ml),
      carryoverExpiredOverride: Boolean(r.carryover_expired_override),
      fortificationKcal: r.fortification_kcal === null ? null : Number(r.fortification_kcal),
      bottleType: r.bottle_type === null ? null : String(r.bottle_type),
      nippleType: r.nipple_type === null ? null : String(r.nipple_type),
      additions: Array.isArray(r.additions) ? r.additions.map(String) : [],
      note: r.note === null ? null : String(r.note),
      loggedAt: new Date(r.logged_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
      deletedAt: r.deleted_at === null ? null : new Date(r.deleted_at).toISOString(),
      legacySheetRow: r.legacy_sheet_row === null ? null : Number(r.legacy_sheet_row),
      createdBy: r.created_by === null ? null : String(r.created_by),
      updatedBy: r.updated_by === null ? null : String(r.updated_by),
    }));
    return computeFeedAndDailyMetrics(records).daily;
  } finally {
    await pool.end();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.apiUrl && !args.useDb) {
    throw new Error('Specify either --api-url <url> or --db.');
  }

  const csvText = await loadCsvText(args.csvPath);
  const sheetData = parseSheetCsvViaAppJs(csvText);

  let dbDaily;
  if (args.apiUrl) {
    const res = await fetch(`${args.apiUrl}/api/feeds?days=all`);
    if (!res.ok) throw new Error(`API returned HTTP ${res.status}`);
    const payload = await res.json();
    dbDaily = payload.daily;
  } else {
    dbDaily = await loadDbDailyViaPostgres(args.childSlug);
  }

  const parity = compareDailyParity(sheetData.daily, dbDaily, { tolerance: args.tolerance });
  console.log(
    JSON.stringify(
      {
        parityOk: parity.ok,
        daysCompared: parity.daysCompared,
        discrepancyCount: parity.discrepancies.length,
        discrepancies: parity.discrepancies,
      },
      null,
      2
    )
  );
  if (!parity.ok) process.exit(1);
}

main().catch((err) => {
  console.error('[verify-parity] Error:', err);
  process.exit(1);
});
