import type { ComputedFeed } from '@po/shared';

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function serializeFeedsToCsv(feeds: ComputedFeed[]): string {
  const header = [
    'id',
    'cycle_date',
    'started_at',
    'started_at_inferred',
    'bottle_ml',
    'effective_bottle_ml',
    'not_finished_ml',
    'leftover_action',
    'amount_po_ml',
    'pct_po',
    'amount_tubed_ml',
    'amount_discarded_ml',
    'amount_carried_over_ml',
    'carry_over_unused',
    'emesis_ml',
    'amount_digested_ml',
    'digested_kcal',
    'fortification_kcal',
    'bottle_type',
    'nipple_type',
    'additions',
    'note',
    'parent_feed_id',
    'used_carryover',
    'carryover_used_ml',
    'logged_at',
    'legacy_sheet_row',
  ];

  const lines = [header.join(',')];
  for (const f of feeds) {
    const row = [
      f.id,
      f.cycleDate,
      f.startedAt,
      f.startedAtInferred,
      f.bottleMl,
      f.amountEffectiveBottle,
      f.notFinishedMl,
      f.leftoverAction ?? '',
      f.amountPO,
      f.pctPO !== null ? f.pctPO.toFixed(4) : '',
      f.amountTubed,
      f.amountDiscarded,
      f.amountCarriedOver,
      f.carryOverUnused,
      f.emesisMl,
      f.amountDigested,
      f.digestedKcal !== null ? f.digestedKcal.toFixed(2) : '',
      f.fortificationKcal ?? '',
      f.bottleType ?? '',
      f.nippleType ?? '',
      f.additions.join(', '),
      f.note ?? '',
      f.parentFeedId ?? '',
      f.usedCarryover === null ? '' : f.usedCarryover,
      f.carryoverUsedMl,
      f.loggedAt,
      f.legacySheetRow ?? '',
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }

  return `${lines.join('\n')}\n`;
}
