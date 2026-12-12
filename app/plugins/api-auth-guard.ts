import { handleApiAuthError } from '~/composable/authErrorGuard';

// Provides `$api`: the $fetch instance app code must use for the app's own API
// (directly via `useNuxtApp().$api`, or through useApiFetch / useLazyApiFetch).
//
// Since Nuxt 4.6, `$fetch` is imported from #build/fetch and bound once, so a
// plugin can no longer wrap every call by replacing globalThis.$fetch. In the
// browser `$api` carries the session-expiry guard; on the server it is plain
// `$fetch` (SSR navigations are guarded by app/middleware/auth.ts instead).
// test/unit/authorize-request-drift.test.ts keeps bare $fetch/useFetch out of app/.
export default defineNuxtPlugin((nuxtApp) => {
  const api = import.meta.server
    ? $fetch
    : $fetch.create({
        onResponseError: (ctx) => {
          // Contain guard rejections: a throw here would replace the original
          // 401 FetchError at the call site (ofetch awaits hooks).
          void nuxtApp.runWithContext(() => handleApiAuthError(ctx)).catch(() => {});
        },
      });

  return {
    provide: {
      api: api as typeof $fetch,
    },
  };
});
