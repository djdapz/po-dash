import type { PoRepository } from '../../src/repositories/types.js';
import { createInMemoryFeedsRepository } from './feedsRepo.js';
import { createInMemoryIssuesRepository } from './issuesRepo.js';
import { createInMemoryProfileRepository } from './profileRepo.js';
import { createInMemorySleepRepository } from './sleepRepo.js';
import { createSeededStore } from './state.js';

export function createInMemoryRepository(): PoRepository {
  const store = createSeededStore();
  return {
    async ping() {},
    ...createInMemoryFeedsRepository(store),
    ...createInMemoryProfileRepository(store),
    ...createInMemoryIssuesRepository(store),
    ...createInMemorySleepRepository(store),
  };
}
