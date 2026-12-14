import { and, eq, isNull } from 'drizzle-orm';
import { cose, decodeCredentialPublicKey, isoBase64URL } from '@simplewebauthn/server/helpers';
import { DB } from '../sqlite-service';
import { credentials } from '../../db/schema';

/** Reads the COSE algorithm id from a base64url COSE public key. Throws if undecodable. */
export function algFromPublicKey(publicKey: string): number {
  const alg = decodeCredentialPublicKey(isoBase64URL.toBuffer(publicKey)).get(cose.COSEKEYS.alg);
  if (typeof alg !== 'number') {
    throw new Error('COSE public key has no numeric alg');
  }
  return alg;
}

/** Fills `alg` for credentials that predate the column. Rows already set are never touched. */
export function backfillCredentialAlgs(): { updated: number; failed: string[] } {
  const rows = DB.select({ id: credentials.id, publicKey: credentials.publicKey })
    .from(credentials)
    .where(isNull(credentials.alg))
    .all();

  let updated = 0;
  const failed: string[] = [];
  for (const row of rows) {
    try {
      const alg = algFromPublicKey(row.publicKey);
      const { changes } = DB.update(credentials)
        .set({ alg })
        .where(and(eq(credentials.id, row.id), isNull(credentials.alg)))
        .run();
      updated += changes;
    } catch {
      failed.push(row.id);
    }
  }
  return { updated, failed };
}
