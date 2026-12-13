import { describe, it, expect } from 'vitest';
import { LEGACY_SUPPORTED_ALGORITHM_IDS } from '../../server/utils/webauthn';

describe('LEGACY_SUPPORTED_ALGORITHM_IDS', () => {
  // SimpleWebAuthn 14 widened its default (adds ES384, and ML-DSA-44 on Node
  // >= 24.7). Registration keeps the v11 set until Stream D moves it on:
  // EdDSA, ES256, RS256, in that preference order.
  it('is the SimpleWebAuthn v11 default set', () => {
    expect(LEGACY_SUPPORTED_ALGORITHM_IDS).toEqual([-8, -7, -257]);
  });
});
