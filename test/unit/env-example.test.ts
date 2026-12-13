import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const example = readFileSync(resolve(here, '../../.env.example'), 'utf8');

describe('.env.example', () => {
  // Nuxt accepts any NUXT_APP_SECRET of 32+ characters. A filled-in example
  // value would be a publicly known secret if the file were copied as-is, and
  // anyone could forge session cookies. Left empty, a copied file fails loudly.
  it('ships NUXT_APP_SECRET empty', () => {
    const line = example.split('\n').find((l) => l.startsWith('NUXT_APP_SECRET='));
    expect(line).toBe('NUXT_APP_SECRET=');
  });
});
