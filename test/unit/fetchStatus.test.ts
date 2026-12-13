import { describe, it, expect } from 'vitest';
import { isAwaitingData } from '../../app/composable/fetchStatus';

describe('isAwaitingData', () => {
  // A `server: false` fetch is 'idle' while the server renders the page, and
  // already 'pending' when the browser hydrates it. Both must read as loading,
  // or the server HTML and the first client render disagree.
  it("treats 'idle' as awaiting data", () => {
    expect(isAwaitingData('idle')).toBe(true);
  });

  it("treats 'pending' as awaiting data", () => {
    expect(isAwaitingData('pending')).toBe(true);
  });

  it("treats 'success' and 'error' as settled", () => {
    expect(isAwaitingData('success')).toBe(false);
    expect(isAwaitingData('error')).toBe(false);
  });
});
