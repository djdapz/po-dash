import type { DbPool } from '../db.js';
import { createPgFeedsRepository } from './feedsRepo.js';
import { createPgIssuesRepository } from './issuesRepo.js';
import { createPgProfileRepository } from './profileRepo.js';
import { createPgSleepRepository } from './sleepRepo.js';
import { HttpError, type CreateFeedResult, type PoRepository } from './types.js';

export { HttpError, type CreateFeedResult, type PoRepository };

export function createPgRepository(pool: DbPool): PoRepository {
  return {
    async ping() {
      await pool.query('SELECT 1');
    },
    ...createPgFeedsRepository(pool),
    ...createPgProfileRepository(pool),
    ...createPgIssuesRepository(pool),
    ...createPgSleepRepository(pool),
  };
}
