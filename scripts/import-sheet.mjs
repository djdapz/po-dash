#!/usr/bin/env node
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { computeFeedAndDailyMetrics } from '../packages/shared/dist/index.js';
import {
  compareDailyParity,
  LIVE_SHEET_CSV_URL,
  parseSheetCsvViaAppJs,
  transformSheetFeedsToDbRecords,
} from './lib/sheetAdapter.mjs';

const require = createRequire(import.meta.url);

function parseArgs(argv) {
  const args = {
    csvPath: null,
    dryRun: false,
    childSlug: 'siena',
    skipDefaults: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--csv' && argv[i + 1]) args.csvPath = argv[++i];
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--child-slug' && argv[i + 1]) args.childSlug = argv[++i];
    else if (a === '--skip-defaults') args.skipDefaults = true;
    else if (a === '--help' || a === '-h') {
      console.log(
        'Usage: node scripts/import-sheet.mjs [--csv <file>] [--dry-run] [--child-slug siena] [--skip-defaults]'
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

function createPgPool() {
  const pg = require('pg');
  pg.types.setTypeParser(1082, (v) => v);
  if (process.env.DATABASE_URL) {
    return new pg.Pool({ connectionString: process.env.DATABASE_URL });
  }
  if (process.env.DB_HOST) {
    return new pg.Pool({
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT ?? '5432'),
      database: process.env.DB_NAME ?? 'siena_po',
      user: process.env.DB_USER ?? 'siena_po_app',
      password: process.env.DB_PASSWORD ?? '',
    });
  }
  if (process.env.CLOUD_SQL_INSTANCE) {
    return new pg.Pool({
      host: `/cloudsql/${process.env.CLOUD_SQL_INSTANCE}`,
      database: process.env.DB_NAME ?? 'siena_po',
      user: process.env.DB_USER ?? 'siena_po_app',
      password: process.env.DB_PASSWORD ?? '',
    });
  }
  throw new Error('Set DATABASE_URL, DB_HOST + DB_*, or CLOUD_SQL_INSTANCE + DB_*.');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const csvText = await loadCsvText(args.csvPath);
  const sheetData = parseSheetCsvViaAppJs(csvText);

  if (args.dryRun) {
    const transformed = transformSheetFeedsToDbRecords(sheetData.feeds, {
      childId: '00000000-0000-4000-8000-000000000000',
      timeZone: 'America/Chicago',
    });
    const dbMetrics = computeFeedAndDailyMetrics(transformed.records);
    const parity = compareDailyParity(sheetData.daily, dbMetrics.daily);

    console.log(
      JSON.stringify(
        {
          mode: 'dry-run',
          feedsParsed: sheetData.feeds.length,
          daysCompared: parity.daysCompared,
          linkedCarryOvers: transformed.linkedCarryOvers,
          inferredDefaults: transformed.defaults,
          parityOk: parity.ok,
          discrepancyCount: parity.discrepancies.length,
        },
        null,
        2
      )
    );
    if (!parity.ok) {
      console.error('Parity discrepancies:', JSON.stringify(parity.discrepancies, null, 2));
      process.exit(1);
    }
    return;
  }

  const pool = createPgPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const childRes = await client.query(
      'SELECT id, timezone FROM children WHERE slug = $1 LIMIT 1',
      [args.childSlug]
    );
    if (!childRes.rows[0]) {
      throw new Error(`Child slug "${args.childSlug}" not found. Run Flyway migrations first.`);
    }
    const childId = String(childRes.rows[0].id);
    const timeZone = String(childRes.rows[0].timezone);

    const transformed = transformSheetFeedsToDbRecords(sheetData.feeds, { childId, timeZone });
    let inserted = 0;
    let skipped = 0;

    // Track actual persisted UUIDs by legacy_sheet_row so re-runs keep valid parent links
    const existingRes = await client.query(
      'SELECT id, legacy_sheet_row FROM feeds WHERE child_id = $1 AND legacy_sheet_row IS NOT NULL',
      [childId]
    );
    const idByLegacyRow = new Map(
      existingRes.rows.map((r) => [Number(r.legacy_sheet_row), String(r.id)])
    );
    const rowByTempId = new Map(transformed.records.map((r) => [r.id, r.legacySheetRow]));

    for (const rec of transformed.records) {
      const parentLegacyRow = rec.parentFeedId ? rowByTempId.get(rec.parentFeedId) : null;
      const resolvedParentId =
        parentLegacyRow !== null && parentLegacyRow !== undefined
          ? (idByLegacyRow.get(parentLegacyRow) ?? rec.parentFeedId)
          : null;

      const res = await client.query(
        `INSERT INTO feeds (
           id, child_id, started_at, started_at_inferred, cycle_date, legacy_slot_code,
           bottle_ml, not_finished_ml, leftover_action, emesis_ml,
           parent_feed_id, used_carryover, carryover_used_ml, carryover_expired_override,
           fortification_kcal, bottle_type, nipple_type, additions, note,
           logged_at, legacy_sheet_row
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
         ON CONFLICT (child_id, legacy_sheet_row) WHERE legacy_sheet_row IS NOT NULL
         DO NOTHING
         RETURNING id`,
        [
          rec.id,
          rec.childId,
          rec.startedAt,
          rec.startedAtInferred,
          rec.cycleDate,
          rec.legacySlotCode,
          rec.bottleMl,
          rec.notFinishedMl,
          rec.leftoverAction,
          rec.emesisMl,
          resolvedParentId,
          rec.usedCarryover,
          rec.carryoverUsedMl,
          rec.carryoverExpiredOverride,
          rec.fortificationKcal,
          rec.bottleType,
          rec.nippleType,
          rec.additions,
          rec.note,
          rec.loggedAt,
          rec.legacySheetRow,
        ]
      );

      if (res.rows[0]) {
        inserted += 1;
        idByLegacyRow.set(rec.legacySheetRow, String(res.rows[0].id));
      } else {
        skipped += 1;
      }
    }

    if (!args.skipDefaults) {
      const sets = [];
      const params = [];
      const add = (col, val) => {
        params.push(val);
        sets.push(`${col} = $${params.length}`);
      };
      if (transformed.defaults.defaultBottleMl !== null) {
        add('default_bottle_ml', transformed.defaults.defaultBottleMl);
      }
      if (transformed.defaults.defaultLeftoverAction !== null) {
        add('default_leftover_action', transformed.defaults.defaultLeftoverAction);
      }
      if (transformed.defaults.defaultFortificationKcal !== null) {
        add('default_fortification_kcal', transformed.defaults.defaultFortificationKcal);
      }
      if (transformed.defaults.defaultBottleType !== null) {
        add('default_bottle_type', transformed.defaults.defaultBottleType);
      }
      if (transformed.defaults.defaultNippleType !== null) {
        add('default_nipple_type', transformed.defaults.defaultNippleType);
      }
      if (sets.length > 0) {
        params.push(childId);
        await client.query(
          `UPDATE children SET ${sets.join(', ')} WHERE id = $${params.length}`,
          params
        );
      }
    }

    await client.query('COMMIT');
    console.log(
      JSON.stringify(
        {
          mode: 'import',
          childSlug: args.childSlug,
          inserted,
          skipped,
          linkedCarryOvers: transformed.linkedCarryOvers,
          updatedDefaults: !args.skipDefaults,
        },
        null,
        2
      )
    );
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[import-sheet] Error:', err);
  process.exit(1);
});
