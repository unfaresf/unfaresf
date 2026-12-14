import { describe, it, expect, afterEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { algFromPublicKey, backfillCredentialAlgs } from './passkey-algorithms';
import { DB } from '../sqlite-service';
import { credentials, users } from '../../db/schema';

const ES256 = 'pQECAyYgASFYIAJO8qM8-hX2DayL1FxBcDaL7OjTJMRJyikSVykP5053IlggmbfwYlykU-qf1gEZ1ppWwegKWuk_frTx6-tVhW06n1A';
const EDDSA = 'pAEBAycgBiFYIC98COT7cNq-vGaWeFgg4XyRZvyHahEukbeomlm40cU5';

describe('algFromPublicKey', () => {
  it('reads ES256', () => expect(algFromPublicKey(ES256)).toBe(-7));
  it('reads EdDSA', () => expect(algFromPublicKey(EDDSA)).toBe(-8));
  it('throws on undecodable input', () => {
    expect(() => algFromPublicKey('not-cose')).toThrow();
  });
});

describe('backfillCredentialAlgs', () => {
  const userName = 'passkey-alg-backfill-test-user';

  afterEach(async () => {
    await DB.delete(users).where(eq(users.userName, userName));
  });

  const seed = async (rows: { id: string; publicKey: string; alg?: number | null }[]) => {
    const [user] = await DB.insert(users).values({ userName }).returning();
    await DB.insert(credentials).values(rows.map(r => ({
      userId: user!.id,
      id: r.id,
      publicKey: r.publicKey,
      counter: 0,
      backedUp: 0,
      transports: '[]',
      alg: r.alg ?? null,
    })));
  };
  const algOf = async (id: string) =>
    (await DB.select().from(credentials).where(eq(credentials.id, id)))[0]!.alg;

  it('fills alg for decodable rows, reports the rest, and is idempotent', async () => {
    await seed([
      { id: 'bf-es256', publicKey: ES256 },
      { id: 'bf-eddsa', publicKey: EDDSA },
      { id: 'bf-bad', publicKey: 'not-cose' },
    ]);

    expect(backfillCredentialAlgs()).toEqual({ updated: 2, failed: ['bf-bad'] });
    expect(await algOf('bf-es256')).toBe(-7);
    expect(await algOf('bf-eddsa')).toBe(-8);
    expect(await algOf('bf-bad')).toBeNull();

    expect(backfillCredentialAlgs()).toEqual({ updated: 0, failed: ['bf-bad'] });
  });

  it('never touches a row whose alg is already set', async () => {
    await seed([{ id: 'bf-set', publicKey: ES256, alg: -257 }]);

    expect(backfillCredentialAlgs()).toEqual({ updated: 0, failed: [] });
    expect(await algOf('bf-set')).toBe(-257);
  });
});
