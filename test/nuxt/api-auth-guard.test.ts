import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mockNuxtImport, registerEndpoint } from '@nuxt/test-utils/runtime';
import { createError } from 'h3';
import { handleApiAuthError, isGuardedApiUrl } from '../../app/composable/authErrorGuard';
import authGuardPlugin from '../../app/plugins/api-auth-guard';
import { useApiFetch, useLazyApiFetch } from '../../app/composables/api-fetch';
import { mountSuspended } from '@nuxt/test-utils/runtime';
import { defineComponent, h } from 'vue';

const { state } = vi.hoisted(() => ({
  state: {
    loggedIn: true,
    routePath: '/reports',
    routeFullPath: '/reports?tab=new',
    clear: vi.fn(async () => {}),
    session: { value: { user: { id: 1 } } as any },
    toastAdd: vi.fn(),
    navigate: vi.fn(async () => {}),
  },
}));

// `fetch` is what nuxt-auth-utils' session plugin calls while Nuxt boots;
// @nuxt/test-utils v4 applies these mocks before the app starts.
mockNuxtImport('useUserSession', () => () => ({
  loggedIn: { value: state.loggedIn },
  clear: state.clear,
  session: state.session,
  fetch: async () => {},
}));
mockNuxtImport('useToast', () => () => ({ add: state.toastAdd }));
mockNuxtImport('useRoute', () => () => ({ path: state.routePath, fullPath: state.routeFullPath }));
mockNuxtImport('navigateTo', () => state.navigate);

const ctx = (status: number | undefined, request: unknown = '/api/reports') =>
  ({ request, response: status === undefined ? undefined : ({ status, url: String(request) } as any) }) as any;

beforeEach(() => {
  state.loggedIn = true;
  state.routePath = '/reports';
  state.routeFullPath = '/reports?tab=new';
  state.session = { value: { user: { id: 1 } } };
  state.clear = vi.fn(async () => {});
  state.toastAdd.mockClear();
  state.navigate.mockClear();
});

describe('isGuardedApiUrl', () => {
  it('guards app API paths and exempts session + webauthn (string, Request, undefined)', () => {
    expect(isGuardedApiUrl('/api/reports')).toBe(true);
    expect(isGuardedApiUrl(new Request('https://x.test/api/reports'))).toBe(true);
    expect(isGuardedApiUrl('/api/_auth/session')).toBe(false);
    expect(isGuardedApiUrl(new Request('https://x.test/api/webauthn/authenticate'))).toBe(false);
    expect(isGuardedApiUrl(undefined, { url: '/api/_auth/session' } as any)).toBe(false);
  });
  it('does not guard non-API urls (other hosts, other app paths)', () => {
    expect(isGuardedApiUrl('https://api.example.com/v1/thing')).toBe(false);
    expect(isGuardedApiUrl('/api/reports?foo=/api/_auth/x')).toBe(true);
  });
});

describe('handleApiAuthError', () => {
  it('logged-in 401: clears, toasts once, redirects with redirect=', async () => {
    await handleApiAuthError(ctx(401));
    expect(state.clear).toHaveBeenCalledTimes(1);
    expect(state.toastAdd).toHaveBeenCalledTimes(1);
    expect(state.navigate).toHaveBeenCalledWith({
      path: '/sign-in',
      query: { redirect: '/reports?tab=new' },
    });
  });

  it('never-authed 401: clears + redirects, no toast', async () => {
    state.loggedIn = false;
    await handleApiAuthError(ctx(401));
    expect(state.clear).toHaveBeenCalledTimes(1);
    expect(state.toastAdd).not.toHaveBeenCalled();
    expect(state.navigate).toHaveBeenCalled();
  });

  it('ignores 401 on exempt urls', async () => {
    await handleApiAuthError(ctx(401, '/api/_auth/session'));
    await handleApiAuthError(ctx(401, '/api/webauthn/authenticate'));
    expect(state.clear).not.toHaveBeenCalled();
    expect(state.navigate).not.toHaveBeenCalled();
  });

  it('ignores 401 on non-API urls (a third-party 401 is not session expiry)', async () => {
    await handleApiAuthError(ctx(401, 'https://api.example.com/v1/thing'));
    expect(state.clear).not.toHaveBeenCalled();
    expect(state.navigate).not.toHaveBeenCalled();
  });

  it('ignores 403', async () => {
    await handleApiAuthError(ctx(403, '/api/users'));
    expect(state.clear).not.toHaveBeenCalled();
    expect(state.navigate).not.toHaveBeenCalled();
  });

  it('ignores a network error (no response)', async () => {
    await handleApiAuthError(ctx(undefined));
    expect(state.clear).not.toHaveBeenCalled();
  });

  it('does not navigate when already on /sign-in', async () => {
    state.routePath = '/sign-in';
    await handleApiAuthError(ctx(401));
    expect(state.clear).toHaveBeenCalledTimes(1);
    expect(state.navigate).not.toHaveBeenCalled();
  });

  it('dedupes concurrent 401s to one logout', async () => {
    let release: () => void = () => {};
    state.clear = vi.fn(() => new Promise<void>((r) => { release = r; }));
    const a = handleApiAuthError(ctx(401));
    const b = handleApiAuthError(ctx(401));
    release();
    await Promise.all([a, b]);
    expect(state.clear).toHaveBeenCalledTimes(1);
    expect(state.navigate).toHaveBeenCalledTimes(1);
  });

  it('fires again on a later, separate 401', async () => {
    await handleApiAuthError(ctx(401));
    await handleApiAuthError(ctx(401));
    expect(state.clear).toHaveBeenCalledTimes(2);
  });

  it('resets local session when clear() rejects', async () => {
    state.clear = vi.fn(async () => { throw new Error('offline'); });
    await handleApiAuthError(ctx(401));
    expect(state.session.value).toBeNull();
    expect(state.navigate).toHaveBeenCalled();
  });
});

describe('api-auth-guard plugin wiring', () => {
  it('provides an $api that routes a real 401 through handleApiAuthError', async () => {
    const unregister = registerEndpoint('/api/reports', () => { throw createError({ statusCode: 401 }); });
    try {
      // @ts-expect-error minimal fake nuxtApp
      const { provide } = await authGuardPlugin({ runWithContext: (fn: () => unknown) => fn() });
      await provide.api('/api/reports').catch(() => {});
      expect(state.navigate).toHaveBeenCalledWith(
        expect.objectContaining({ path: '/sign-in' }),
      );
    } finally {
      unregister();
    }
  });

  it('is installed in the app: useNuxtApp().$api carries the guard', async () => {
    const unregister = registerEndpoint('/api/reports', () => { throw createError({ statusCode: 401 }); });
    try {
      await useNuxtApp().$api('/api/reports').catch(() => {});
      expect(state.navigate).toHaveBeenCalledWith(
        expect.objectContaining({ path: '/sign-in' }),
      );
    } finally {
      unregister();
    }
  });

  it('lets a 401 from bare $fetch through unguarded (why app code must use $api)', async () => {
    const unregister = registerEndpoint('/api/reports', () => { throw createError({ statusCode: 401 }); });
    try {
      await $fetch('/api/reports').catch(() => {});
      expect(state.navigate).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  });
});

describe('useApiFetch / useLazyApiFetch send requests through the guarded $api', () => {
  // These composables inject `$api` as useFetch's fetcher on the client. If
  // that injection is lost, a 401 on a page like /reports/:id leaves the user
  // on a blank page instead of bouncing to sign-in.
  for (const [name, composable] of [['useApiFetch', useApiFetch], ['useLazyApiFetch', useLazyApiFetch]] as const) {
    it(`${name}: a 401 bounces to sign-in`, async () => {
      const unregister = registerEndpoint('/api/reports/1', () => { throw createError({ statusCode: 401 }); });
      try {
        const Probe = defineComponent({
          setup() {
            composable('/api/reports/1', { server: false, key: `guard-probe-${name}` });
            return () => h('div');
          },
        });
        await mountSuspended(Probe);
        await vi.waitFor(() =>
          expect(state.navigate).toHaveBeenCalledWith(expect.objectContaining({ path: '/sign-in' })),
        );
      } finally {
        unregister();
      }
    });
  }
});
