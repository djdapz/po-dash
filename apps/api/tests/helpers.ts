import { createApp } from '../src/app.js';
import { createInMemoryRepository } from './inMemory/index.js';

export function makeTestApp() {
  const repo = createInMemoryRepository();
  const app = createApp({
    repo,
    corsOrigins: ['https://djdapz.github.io', 'http://localhost:8080'],
    defaultChildSlug: 'siena',
  });
  return { app, repo };
}
