// useFetch / useLazyFetch that fetch through the guarded `$api` in the browser
// (see app/plugins/api-auth-guard.ts). On the server no custom $fetch is passed,
// so useFetch keeps forwarding the request's cookies via useRequestFetch().
// createUseFetch is a compiler macro: these must stay exported from a scanned
// directory (app/composables/) for Nuxt to inject their keys.
export const useApiFetch = createUseFetch((callerOptions) => ({
  ...(import.meta.client ? { $fetch: useNuxtApp().$api } : {}),
  ...callerOptions,
}));

export const useLazyApiFetch = createUseFetch((callerOptions) => ({
  lazy: true,
  ...(import.meta.client ? { $fetch: useNuxtApp().$api } : {}),
  ...callerOptions,
}));
