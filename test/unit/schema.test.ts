import { describe, it, expect, afterEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { mapIntegrationOptionSchema, credentials, users } from '../../db/schema';
import { DB } from '../../server/sqlite-service';

describe('mapIntegrationOptionSchema.sourceMode', () => {
  it('is undefined when omitted (component falls back to tiles at runtime)', () => {
    const parsed = mapIntegrationOptionSchema.parse({ type: 'map' });
    expect(parsed.sourceMode).toBeUndefined();
  });

  it('accepts geojson', () => {
    const parsed = mapIntegrationOptionSchema.parse({ type: 'map', sourceMode: 'geojson' });
    expect(parsed.sourceMode).toBe('geojson');
  });

  it('rejects unknown values', () => {
    expect(() => mapIntegrationOptionSchema.parse({ type: 'map', sourceMode: 'nope' })).toThrow();
  });
});

describe('credentials passkey metadata columns', () => {
  const userName = 'schema-test-credential-columns';

  afterEach(async () => {
    await DB.delete(users).where(eq(users.userName, userName));
  });

  async function seedUser() {
    const [user] = await DB.insert(users).values({ userName }).returning({ id: users.id });
    return user!.id;
  }

  it('reads the new columns back as null for a legacy-shaped insert', async () => {
    const userId = await seedUser();
    await DB.insert(credentials).values({
      userId,
      id: 'schema-test-legacy',
      publicKey: 'pk',
      counter: 0,
      backedUp: 0,
      transports: '[]',
    });

    const [row] = await DB.select().from(credentials).where(eq(credentials.id, 'schema-test-legacy'));
    expect(row!.name).toBeNull();
    expect(row!.alg).toBeNull();
    expect(row!.aaguid).toBeNull();
    expect(row!.createdAt).toBeNull();
    expect(row!.lastUsedAt).toBeNull();
  });

  it('stores and returns the new columns', async () => {
    const userId = await seedUser();
    const createdAt = new Date('2026-01-02T03:04:05Z');
    await DB.insert(credentials).values({
      userId,
      id: 'schema-test-full',
      publicKey: 'pk',
      counter: 0,
      backedUp: 0,
      transports: '[]',
      alg: -7,
      aaguid: 'adce0002-35bc-c60a-648b-0b25f1f05503',
      name: 'Phone',
      createdAt,
    });

    const [row] = await DB.select().from(credentials).where(eq(credentials.id, 'schema-test-full'));
    expect(row!.alg).toBe(-7);
    expect(row!.aaguid).toBe('adce0002-35bc-c60a-648b-0b25f1f05503');
    expect(row!.name).toBe('Phone');
    expect(row!.createdAt).toEqual(createdAt);
    expect(row!.lastUsedAt).toBeNull();
  });
});
