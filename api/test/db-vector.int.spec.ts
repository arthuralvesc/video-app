import { readFileSync } from 'node:fs';
import pg from 'pg';

// ADR 0001: local pgvector matches the version Neon runs. The pin is the
// Postgres image tag in docker-compose.yaml.
const compose = readFileSync(
  new URL('../../docker-compose.yaml', import.meta.url),
  'utf8',
);
const pin = /pgvector\/pgvector:(\d+\.\d+\.\d+)-pg\d+/.exec(compose)?.[1];

const client = new pg.Client({
  connectionString:
    process.env.DATABASE_URL ?? 'postgres://app:app@localhost:55301/videos',
});

beforeAll(async () => {
  await client.connect();
  await client.query('CREATE EXTENSION IF NOT EXISTS vector');
});

afterAll(async () => {
  await client.end();
});

describe('pgvector (ADR 0001)', () => {
  it('pins the Postgres image to a pgvector version', () => {
    expect(pin).toBeDefined();
  });

  it('runs the pinned extension version', async () => {
    const { rows } = await client.query<{ extversion: string }>(
      "SELECT extversion FROM pg_extension WHERE extname = 'vector'",
    );
    expect(rows[0]?.extversion).toBe(pin);
  });

  it('returns the nearest row by cosine distance', async () => {
    await client.query(
      'CREATE TEMP TABLE items (id int PRIMARY KEY, embedding vector(3))',
    );
    await client.query(
      "INSERT INTO items VALUES (1, '[1,0,0]'), (2, '[0,1,0]'), (3, '[0,0,1]')",
    );
    const { rows } = await client.query<{ id: number }>(
      'SELECT id FROM items ORDER BY embedding <=> $1 LIMIT 1',
      ['[0.1,0.9,0]'],
    );
    expect(rows).toEqual([{ id: 2 }]);
  });
});
