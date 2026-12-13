import { it, expect, afterEach, beforeEach, describe } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { DB } from '../sqlite-service';
import { users, credentials } from '../../db/schema';
import { listPasskeys, passkeyOwner, renamePasskey, deletePasskey } from './passkeys';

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
