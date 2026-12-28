import type { AppIssue, BottleTare, ChildProfile, FeedRecord, WeightLog } from '@po/shared';

export interface InMemoryStore {
  child: ChildProfile;
  feeds: Map<string, FeedRecord>;
  weights: Map<string, WeightLog>;
  tares: BottleTare[];
  dismissed: Set<string>;
  issues: Map<string, AppIssue>;
}

export function createSeededStore(): InMemoryStore {
  const now = '2026-12-19T12:00:00.000Z';
  const child: ChildProfile = {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'siena',
    name: 'Siena',
    dob: '2026-10-01',
    timezone: 'America/Chicago',
    dayStartHour: 7,
    nicuDailyGoalMl: 800,
    overnightFeedsPlanned: 2,
    defaultBottleMl: 100,
    defaultLeftoverAction: 'discarded',
    defaultFortificationKcal: 20,
    defaultBottleType: 'Wide',
    defaultNippleType: 'P',
    createdAt: now,
    updatedAt: now,
  };

  return {
    child,
    feeds: new Map<string, FeedRecord>(),
    weights: new Map<string, WeightLog>([
      [
        '22222222-2222-4222-8222-222222222222',
        {
          id: '22222222-2222-4222-8222-222222222222',
          childId: child.id,
          measuredAt: now,
          weightGrams: 4624,
          source: 'home_scale',
          note: 'Initial baseline',
          createdAt: now,
          deletedAt: null,
          createdBy: null,
        },
      ],
    ]),
    tares: [
      {
        id: '33333333-3333-4333-8333-333333333331',
        childId: child.id,
        label: 'Glass',
        tareGrams: 160,
        sortOrder: 1,
        updatedAt: now,
      },
      {
        id: '33333333-3333-4333-8333-333333333332',
        childId: child.id,
        label: 'Plastic',
        tareGrams: 54.54,
        sortOrder: 2,
        updatedAt: now,
      },
    ],
    dismissed: new Set<string>(),
    issues: new Map<string, AppIssue>(),
  };
}
