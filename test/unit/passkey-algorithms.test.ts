import { describe, it, expect } from 'vitest';
import { algorithmLabel, passkeySummaryText } from '../../shared/utils/passkey-algorithms';

describe('algorithmLabel', () => {
  it.each([
    [-8, 'EdDSA (Ed25519)'],
    [-7, 'ES256 (P-256)'],
    [-35, 'ES384 (P-384)'],
    [-257, 'RS256 (RSA)'],
    [-48, 'ML-DSA-44'],
    [-49, 'ML-DSA-65'],
    [-50, 'ML-DSA-87'],
    [null, 'Unknown'],
    [-999, 'Unknown (alg -999)'],
    [0, 'Unknown (alg 0)'],
  ])('labels %s as %s', (alg, label) => {
    expect(algorithmLabel(alg)).toBe(label);
  });
});

describe('passkeySummaryText', () => {
  it.each([
    [2, [-7, -8], '2 · ES256 (P-256), EdDSA (Ed25519)'],
    [1, [-7], '1 · ES256 (P-256)'],
    [1, [], '1'],
    [0, [], '0'],
  ])('shows %s passkeys with algs %j as %s', (count, algs, text) => {
    expect(passkeySummaryText(count, algs)).toBe(text);
  });
});
