import { consola } from 'consola';
import { backfillCredentialAlgs } from '../utils/passkey-algorithms';

// Fill credentials.alg for passkeys registered before the column existed.
// Never throws: a bad row or DB error must not stop the server starting.
export default defineNitroPlugin(() => {
  try {
    const { updated, failed } = backfillCredentialAlgs();
    consola.info(`Passkey alg backfill: updated ${updated}, failed ${failed.length}`);
    if (failed.length) {
      consola.warn(`Passkey alg backfill could not decode credentials: ${failed.join(', ')}`);
    }
  } catch (error) {
    consola.error('Passkey alg backfill failed', error);
  }
});
