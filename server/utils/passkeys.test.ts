import { it, expect, afterEach, beforeEach, describe } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { DB } from '../sqlite-service';
import { users, credentials } from '../../db/schema';
import { listPasskeys, passkeyOwner, renamePasskey, deletePasskey, credentialExists, insertCredential, credentialsForUser, passkeySummary } from './passkeys';

const usernames = ['passkeys-test-a', 'passkeys-test-b'];
let a: number;
let b: number;

function addCredential(userId: number, id: string, extra: Partial<typeof credentials.$inferInsert> = {}) {
  DB.insert(credentials).values({
    userId, id, publicKey: 'pk', counter: 0, backedUp: 0, transports: '[]', ...extra,
  }).run();
}

beforeEach(async () => {
  const [userA] = await DB.insert(users).values({ userName: usernames[0]! }).returning({ id: users.id });
  const [userB] = await DB.insert(users).values({ userName: usernames[1]! }).returning({ id: users.id });
  a = userA!.id;
  b = userB!.id;
});

afterEach(async () => {
  await DB.delete(users).where(inArray(users.userName, usernames));
});

describe('listPasskeys', () => {
  it('returns only that user\'s rows, marks current, fills algLabel, oldest first', () => {
    addCredential(a, 'a-new', { name: 'New', alg: -7, createdAt: new Date('2026-02-01T00:00:00Z') });
    addCredential(a, 'a-old', { name: 'Old', alg: -8, createdAt: new Date('2026-01-01T00:00:00Z'), lastUsedAt: new Date('2026-03-01T00:00:00Z') });
    addCredential(b, 'b-1', { alg: -7 });

    const list = listPasskeys(a, 'a-new');

    expect(list.map((p) => p.id)).toEqual(['a-old', 'a-new']);
    expect(list.map((p) => p.current)).toEqual([false, true]);
    expect(list[0]).toEqual({
      id: 'a-old', name: 'Old', alg: -8, algLabel: 'EdDSA (Ed25519)',
      createdAt: new Date('2026-01-01T00:00:00Z'), lastUsedAt: new Date('2026-03-01T00:00:00Z'), current: false,
    });
    expect(list[1]!.algLabel).toBe('ES256 (P-256)');
  });

  it('returns NULL fields as null for a legacy row, listed first', () => {
    addCredential(a, 'a-dated', { createdAt: new Date('2026-01-01T00:00:00Z') });
    addCredential(a, 'a-legacy');

    const list = listPasskeys(a);

    expect(list[0]).toEqual({
      id: 'a-legacy', name: null, alg: null, algLabel: 'Unknown', createdAt: null, lastUsedAt: null, current: false,
    });
    expect(list[1]!.id).toBe('a-dated');
  });
});

describe('passkeyOwner', () => {
  it('returns the owner id, or null for an unknown credential', () => {
    addCredential(a, 'a-1');
    expect(passkeyOwner('a-1')).toBe(a);
    expect(passkeyOwner('nope')).toBeNull();
  });
});

describe('renamePasskey', () => {
  it('renames the owner\'s row', () => {
    addCredential(a, 'a-1', { name: 'Old' });
    expect(renamePasskey(a, 'a-1', 'Laptop')).toBe(true);
    expect(DB.select().from(credentials).where(eq(credentials.id, 'a-1')).get()!.name).toBe('Laptop');
  });

  it('returns false for another user\'s id and leaves the row unchanged', () => {
    addCredential(b, 'b-1', { name: 'Mine' });
    expect(renamePasskey(a, 'b-1', 'Hijacked')).toBe(false);
    expect(DB.select().from(credentials).where(eq(credentials.id, 'b-1')).get()!.name).toBe('Mine');
  });
});

describe('deletePasskey', () => {
  it('deletes one of two, then refuses to delete the last', () => {
    addCredential(a, 'a-1');
    addCredential(a, 'a-2');

    expect(deletePasskey(a, 'a-1')).toBe('deleted');
    expect(deletePasskey(a, 'a-2')).toBe('last');
    expect(listPasskeys(a).map((p) => p.id)).toEqual(['a-2']);
  });

  it('returns not-found for another user\'s id and deletes nothing', () => {
    addCredential(a, 'a-1');
    addCredential(a, 'a-2');
    addCredential(b, 'b-1');
    addCredential(b, 'b-2');

    expect(deletePasskey(a, 'b-1')).toBe('not-found');
    expect(listPasskeys(b)).toHaveLength(2);
  });

  it('returns not-found for an unknown id', () => {
    addCredential(a, 'a-1');
    expect(deletePasskey(a, 'nope')).toBe('not-found');
  });
});

describe('credentialExists', () => {
  it('is true for the owner\'s id', () => {
    addCredential(a, 'a-1');
    expect(credentialExists(a, 'a-1')).toBe(true);
  });

  it('is false once the passkey is deleted', () => {
    addCredential(a, 'a-1');
    addCredential(a, 'a-2');
    expect(deletePasskey(a, 'a-1')).toBe('deleted');
    expect(credentialExists(a, 'a-1')).toBe(false);
    expect(credentialExists(a, 'a-2')).toBe(true);
  });

  it('is false for another user\'s id', () => {
    addCredential(b, 'b-1');
    expect(credentialExists(a, 'b-1')).toBe(false);
  });
});

describe('insertCredential', () => {
  it('stores name, alg, aaguid and sets created_at', () => {
    const before = Math.floor(Date.now() / 1000) - 1;
    insertCredential({
      userId: a, id: 'ins-1', publicKey: 'pk', counter: 3, backedUp: true,
      transports: ['internal', 'hybrid'], alg: -7, aaguid: 'aaguid-1', name: 'Laptop',
    });

    const row = DB.select().from(credentials).where(eq(credentials.id, 'ins-1')).get()!;
    expect(row.userId).toBe(a);
    expect(row.name).toBe('Laptop');
    expect(row.alg).toBe(-7);
    expect(row.aaguid).toBe('aaguid-1');
    expect(row.counter).toBe(3);
    expect(row.backedUp).toBe(1);
    expect(row.transports).toBe('["internal","hybrid"]');
    expect(row.createdAt!.getTime() / 1000).toBeGreaterThanOrEqual(before);
  });

  it('accepts a null name and aaguid', () => {
    insertCredential({ userId: a, id: 'ins-2', publicKey: 'pk', counter: 0, backedUp: false, transports: [], alg: -8, aaguid: null, name: null });
    const row = DB.select().from(credentials).where(eq(credentials.id, 'ins-2')).get()!;
    expect(row.name).toBeNull();
    expect(row.aaguid).toBeNull();
    expect(row.backedUp).toBe(0);
  });
});

describe('credentialsForUser', () => {
  it('returns only that user\'s ids with parsed transports', () => {
    addCredential(a, 'c-1', { transports: '["internal"]' });
    addCredential(a, 'c-2', { transports: 'not json' });
    addCredential(b, 'c-3');
    const list = credentialsForUser(a);
    expect(list.map((c) => c.id).sort()).toEqual(['c-1', 'c-2']);
    expect(list.find((c) => c.id === 'c-1')!.transports).toEqual(['internal']);
    expect(list.find((c) => c.id === 'c-2')!.transports).toEqual([]);
  });
});

describe('passkeySummary', () => {
  it('counts every passkey and lists distinct non-null algs, sorted', () => {
    addCredential(a, 'a-1', { alg: -7 });
    addCredential(a, 'a-2', { alg: -7 });
    addCredential(a, 'a-3', { alg: -8 });
    addCredential(a, 'a-4');
    addCredential(b, 'b-1', { alg: -257 });

    const summary = passkeySummary([a, b]);

    expect(summary.get(a)).toEqual({ count: 4, algs: [-8, -7] });
    expect(summary.get(b)).toEqual({ count: 1, algs: [-257] });
  });

  it('omits users without passkeys and only covers the ids asked for', () => {
    addCredential(a, 'a-1', { alg: -7 });

    expect(passkeySummary([b]).has(b)).toBe(false);
    expect(passkeySummary([b]).has(a)).toBe(false);
  });

  it('returns an empty map for no ids', () => {
    expect(passkeySummary([]).size).toBe(0);
  });
});
