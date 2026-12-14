// Pure helper (no Nuxt runtime imports): shared by app and server code.
const ALGORITHM_LABELS: Record<number, string> = {
  [-8]: 'EdDSA (Ed25519)',
  [-7]: 'ES256 (P-256)',
  [-35]: 'ES384 (P-384)',
  [-257]: 'RS256 (RSA)',
  [-48]: 'ML-DSA-44',
  [-49]: 'ML-DSA-65',
  [-50]: 'ML-DSA-87',
};

export function algorithmLabel(alg: number | null): string {
  if (alg === null) return 'Unknown';
  return ALGORITHM_LABELS[alg] ?? `Unknown (alg ${alg})`;
}

// Admin users table cell: "2 · ES256 (P-256), EdDSA (Ed25519)", or just the
// count when no algorithm is known (no passkeys, or only undecodable ones).
export function passkeySummaryText(count: number, algs: number[]): string {
  if (algs.length === 0) return String(count);
  return `${count} · ${algs.map(algorithmLabel).join(', ')}`;
}
