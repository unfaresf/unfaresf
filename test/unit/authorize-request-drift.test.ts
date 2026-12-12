import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, relative, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const serverDir = resolve(here, '../../server');
const apiDir = resolve(serverDir, 'api');
const appDir = resolve(here, '../../app');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = resolve(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const RAW_AUTHORIZE = /\bauthorize\s*\(\s*event\b/;
const USES_AUTHORIZE_REQUEST = /authorizeRequest\s*\(\s*event\b/;

// Handlers that are intentionally unauthenticated (the webauthn sign-in flows
// themselves — they cannot require a session to establish one).
const NO_AUTH_HANDLERS = new Set([
  'webauthn/authenticate.post.ts',
  'webauthn/register.post.ts',
]);

describe('no raw authorize(event, ...) left anywhere under server/', () => {
  const serverFiles = walk(serverDir).filter((f) => f.endsWith('.ts'));

  it('scans a non-trivial number of server files', () => {
    expect(serverFiles.length).toBeGreaterThan(20);
  });

  it('has zero raw authorize(event, ...) matches', () => {
    const offenders = serverFiles.filter((f) => RAW_AUTHORIZE.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});

describe('every server/api handler calls authorizeRequest (or is allow-listed)', () => {
  const apiFiles = walk(apiDir).filter((f) => f.endsWith('.ts'));

  it('scans a non-trivial number of handler files', () => {
    expect(apiFiles.length).toBeGreaterThan(20);
  });

  for (const file of apiFiles) {
    const rel = relative(apiDir, file);
    it(`${rel} ${NO_AUTH_HANDLERS.has(rel) ? 'is intentionally unauthenticated' : 'uses authorizeRequest'}`, () => {
      const src = readFileSync(file, 'utf8');
      expect(RAW_AUTHORIZE.test(src)).toBe(false);
      if (!NO_AUTH_HANDLERS.has(rel)) {
        expect(USES_AUTHORIZE_REQUEST.test(src)).toBe(true);
      }
    });
  }
});

// Line numbers (1-based) of per-call `onResponseError` overrides that don't
// hand the response to `reportNonAuthError` within the override itself.
// Catches method (`onResponseError(ctx) {`), property (`onResponseError: fn`)
// and shorthand (`{ onResponseError }`) forms.
const OVERRIDE = /\bonResponseError\s*[:(,}]/g;
function unforwardedOverrides(src: string): number[] {
  const lines: number[] = [];
  for (const match of src.matchAll(OVERRIDE)) {
    // The override runs until the `,` or `}` that closes it at its own depth.
    let depth = 0;
    let end = match.index + 'onResponseError'.length;
    for (; end < src.length; end++) {
      const ch = src[end];
      if (ch === '(' || ch === '{' || ch === '[') depth++;
      else if (ch === ')' || ch === '}' || ch === ']') {
        if (depth === 0) break;
        depth--;
      } else if (ch === ',' && depth === 0) break;
    }
    if (!/\breportNonAuthError\b/.test(src.slice(match.index, end))) {
      lines.push(src.slice(0, match.index).split('\n').length);
    }
  }
  return lines;
}

describe('unforwardedOverrides', () => {
  it('accepts the method form that forwards', () => {
    expect(unforwardedOverrides('useLazyApiFetch(u, {\n  onResponseError(ctx) {\n    reportNonAuthError(ctx);\n  },\n});')).toEqual([]);
  });
  it('accepts a property that is reportNonAuthError itself', () => {
    expect(unforwardedOverrides('useLazyApiFetch(u, { onResponseError: reportNonAuthError });')).toEqual([]);
  });
  it('flags an arrow-function property that does not forward', () => {
    expect(unforwardedOverrides('useLazyApiFetch(u, {\n  onResponseError: (ctx) => toast(ctx),\n});')).toEqual([2]);
  });
  it('flags a property pointing at another handler', () => {
    expect(unforwardedOverrides('useLazyApiFetch(u, { onResponseError: showToast });')).toEqual([1]);
  });
  it('flags shorthand', () => {
    expect(unforwardedOverrides('useLazyApiFetch(u, { onResponseError });')).toEqual([1]);
  });
  it('flags an override even when the file forwards elsewhere', () => {
    const src = 'a(u, { onResponseError(ctx) { reportNonAuthError(ctx); } });\n\n\n\n\nb(u, { onResponseError: (ctx) => toast(ctx) });';
    expect(unforwardedOverrides(src)).toEqual([6]);
  });
  it('ignores mentions in comments and prose', () => {
    expect(unforwardedOverrides('// A per-call `onResponseError` REPLACES the guard')).toEqual([]);
  });
});

describe('client files that override onResponseError forward 401s', () => {
  // A per-call `onResponseError` REPLACES the `$api` guard (ofetch merges
  // options as {...defaults, ...input}), so every override must route 401s
  // through `reportNonAuthError` — otherwise the forced-logout fix silently
  // regresses on that call site.
  const GUARD_PLUGIN = relative(appDir, resolve(here, '../../app/plugins/api-auth-guard.ts'));

  it('every override under app/ forwards to reportNonAuthError', () => {
    const offenders = walk(appDir)
      .filter((f) => /\.(ts|vue)$/.test(f) && !/\.test\.ts$/.test(f) && relative(appDir, f) !== GUARD_PLUGIN)
      .flatMap((f) => unforwardedOverrides(readFileSync(f, 'utf8')).map((line) => `${relative(appDir, f)}:${line}`));
    expect(offenders).toEqual([]);
  });
});
describe('client code reaches the app API through the guarded $api', () => {
  // Since Nuxt 4.6, `$fetch` (and the fetcher inside `useFetch`) is imported
  // from #build/fetch and bound once, so the session-expiry guard can no longer
  // wrap it by replacing globalThis.$fetch. The guard lives on the `$api`
  // instance provided by app/plugins/api-auth-guard.ts; a bare `$fetch(...)`,
  // `useFetch(...)` or `useLazyFetch(...)` in app code silently skips it. Use
  // `useNuxtApp().$api`, `useApiFetch` or `useLazyApiFetch` instead.
  const BARE_FETCH = /(?<![\w.$])\$fetch\s*[<(]/;
  const BARE_USE_FETCH = /\buse(?:Lazy)?Fetch\s*[<(]/;

  it('has no bare $fetch / useFetch / useLazyFetch calls under app/', () => {
    const offenders = walk(appDir)
      .filter((f) => /\.(ts|vue)$/.test(f) && !/\.test\.ts$/.test(f))
      .filter((f) => {
        const src = readFileSync(f, 'utf8');
        return BARE_FETCH.test(src) || BARE_USE_FETCH.test(src);
      })
      .map((f) => relative(appDir, f))
      .sort();
    expect(offenders).toEqual([]);
  });
});
