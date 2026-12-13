// useFetch / useLazyFetch that fetch through the guarded `$api` in the browser
// (see app/plugins/api-auth-guard.ts). On the server no custom $fetch is passed,
// so useFetch keeps forwarding the request's cookies via useRequestFetch().
// createUseFetch is a compiler macro: these must stay exported from a scanned
// directory (app/composables/) for Nuxt to inject their keys.

// A function rather than an inline `...(import.meta.client ? … : {})`: under
// vitest's transform that inline spread evaluates to `{}` (the production
// client bundle is fine), which would leave the guard untested.
function guardedFetcher() {
  return import.meta.client ? { $fetch: useNuxtApp().$api } : {};
}

export const useApiFetch = createUseFetch((callerOptions) => ({
  ...guardedFetcher(),
  ...callerOptions,
}));

export const useLazyApiFetch = createUseFetch((callerOptions) => ({
  lazy: true,
  ...guardedFetcher(),
  ...callerOptions,
}));
