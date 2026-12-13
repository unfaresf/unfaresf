import type { AsyncDataRequestStatus } from '#app';

// True until a useFetch/useAsyncData call has settled. Use it for loading
// states instead of `status === 'pending'` (or the `pending` ref).
//
// A `server: false` fetch is 'idle' while the server renders the page. When
// the browser hydrates, Nuxt starts that fetch before the first client render,
// so the status there is already 'pending'. A loading state keyed on 'pending'
// alone renders differently on the two sides: a hydration mismatch.
export function isAwaitingData(status: AsyncDataRequestStatus): boolean {
  return status === 'idle' || status === 'pending';
}
