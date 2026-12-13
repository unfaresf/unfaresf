// COSE algorithm IDs offered when a passkey is registered: EdDSA (-8),
// ES256 (-7), RS256 (-257), in preference order. This is SimpleWebAuthn v11's
// default. v14 adds ES384 and, on Node >= 24.7, ML-DSA-44, so the list is
// pinned to keep the dependency upgrade from changing which keys users get.
// Stream D (passkey algorithm upgrade) replaces it.
export const LEGACY_SUPPORTED_ALGORITHM_IDS = [-8, -7, -257];
