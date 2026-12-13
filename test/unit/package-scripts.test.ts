import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(resolve(here, '../../package.json'), 'utf8'));

describe('package.json scripts', () => {
  it('db:migrate applies migrations (production runs it after every deploy)', () => {
    expect(pkg.scripts['db:migrate']).toBe('drizzle-kit migrate --config=drizzle.config.ts');
  });
});
