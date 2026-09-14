import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Integration tests need a real PostgreSQL. Locally that comes from the repository `.env`; in CI the
 * workflow exports `DATABASE_URL` for the service container, which takes precedence.
 */
const envPath = resolve(import.meta.dirname, '../../../.env');

if (process.env.DATABASE_URL === undefined && existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

if (process.env.DATABASE_URL === undefined) {
  throw new Error(
    'DATABASE_URL is not set. Run `docker compose up -d postgres` and `cp .env.example .env`, ' +
      'or export DATABASE_URL before running the tests.',
  );
}
