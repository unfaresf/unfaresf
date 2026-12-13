import { DB as db } from '../sqlite-service';
import { algorithmLabel } from '../../shared/utils/passkey-algorithms';

export type PasskeyView = {
  id: string;
  name: string | null;
  alg: number | null;
  algLabel: string;
  createdAt: Date | null;
  lastUsedAt: Date | null;
  current: boolean;
};

type PasskeyRow = {
  id: string;
  name: string | null;
  alg: number | null;
  created_at: number | null;
  last_used_at: number | null;
};

// Timestamps are stored as unix seconds (Drizzle mode: 'timestamp'); rows from
// before Stream B have NULLs. ORDER BY created_at ASC puts NULLs first in SQLite.
// Prepared lazily: the tables must exist when the statement is prepared.
const selectPasskeys = () => db.$client.prepare<[number], PasskeyRow>(
  'SELECT id, name, alg, created_at, last_used_at FROM credentials WHERE user_id = ? ORDER BY created_at ASC, rowid ASC',
);
const selectOwner = () => db.$client.prepare<[string], { user_id: number }>('SELECT user_id FROM credentials WHERE id = ?');
const updateName = () => db.$client.prepare<[string, string, number], void>('UPDATE credentials SET name = ? WHERE id = ? AND user_id = ?');
// A single statement, so concurrent removals can't leave a user with zero passkeys.
const deleteUnlessLast = () => db.$client.prepare<[string, number, number], void>(
  'DELETE FROM credentials WHERE id = ? AND user_id = ? AND (SELECT count(*) FROM credentials WHERE user_id = ?) > 1',
);
const selectOwned = () => db.$client.prepare<[string, number], { id: string }>('SELECT id FROM credentials WHERE id = ? AND user_id = ?');

const toDate = (seconds: number | null) => (seconds === null ? null : new Date(seconds * 1000));

export function listPasskeys(userId: number, currentCredentialId?: string): PasskeyView[] {
  return selectPasskeys().all(userId).map((row) => ({
    id: row.id,
    name: row.name,
    alg: row.alg,
    algLabel: algorithmLabel(row.alg),
    createdAt: toDate(row.created_at),
    lastUsedAt: toDate(row.last_used_at),
    current: row.id === currentCredentialId,
  }));
}

export function passkeyOwner(credentialId: string): number | null {
  return selectOwner().get(credentialId)?.user_id ?? null;
}

export function renamePasskey(userId: number, credentialId: string, name: string): boolean {
  return updateName().run(name, credentialId, userId).changes > 0;
}

export function deletePasskey(userId: number, credentialId: string): 'deleted' | 'last' | 'not-found' {
  if (deleteUnlessLast().run(credentialId, userId, userId).changes > 0) return 'deleted';
  return credentialExists(userId, credentialId) ? 'last' : 'not-found';
}

// Whether the user still has this passkey. A session that signed in with a
// passkey ends once it's gone (server/plugins/authorization-resolver.ts).
export function credentialExists(userId: number, credentialId: string): boolean {
  return selectOwned().get(credentialId, userId) !== undefined;
}

// The single credential INSERT, used by sign-up and by adding a passkey.
// created_at is set in SQL. Callers that need atomicity run it inside their own
// better-sqlite3 transaction.
const insertCredentialStmt = () => db.$client.prepare<{
  userId: number; id: string; publicKey: string; counter: number; backedUp: number;
  transports: string; alg: number; aaguid: string | null; name: string | null;
}, void>(
  'INSERT INTO credentials (user_id, id, public_key, counter, backed_up, transports, alg, aaguid, name, created_at) VALUES (@userId, @id, @publicKey, @counter, @backedUp, @transports, @alg, @aaguid, @name, unixepoch())',
);
const selectUserCredentials = () => db.$client.prepare<[number], { id: string; transports: string }>(
  'SELECT id, transports FROM credentials WHERE user_id = ?',
);

export function insertCredential(row: {
  userId: number; id: string; publicKey: string; counter: number; backedUp: boolean;
  transports: string[]; alg: number; aaguid: string | null; name: string | null;
}): void {
  insertCredentialStmt().run({
    ...row,
    backedUp: row.backedUp ? 1 : 0,
    transports: JSON.stringify(row.transports),
  });
}

// Credential ids and transports for WebAuthn excludeCredentials. Transports are
// stored as a JSON string; anything unparseable counts as none.
export function credentialsForUser(userId: number): { id: string; transports: string[] }[] {
  return selectUserCredentials().all(userId).map((row) => {
    let transports: string[] = [];
    try {
      const parsed = JSON.parse(row.transports);
      if (Array.isArray(parsed)) transports = parsed;
    } catch { /* leave empty */ }
    return { id: row.id, transports };
  });
}

export type PasskeySummary = { count: number; algs: number[] };

// One grouped query for a page of users. Users with no passkeys are absent from
// the map. `count` includes passkeys whose alg is NULL; `algs` does not.
export function passkeySummary(userIds: number[]): Map<number, PasskeySummary> {
  const summary = new Map<number, PasskeySummary>();
  if (userIds.length === 0) return summary;
  const placeholders = userIds.map(() => '?').join(', ');
  const rows = db.$client
    .prepare<number[], { user_id: number; alg: number | null; n: number }>(
      `SELECT user_id, alg, count(*) AS n FROM credentials WHERE user_id IN (${placeholders}) GROUP BY user_id, alg`,
    )
    .all(...userIds);
  for (const row of rows) {
    const entry = summary.get(row.user_id) ?? { count: 0, algs: [] };
    entry.count += row.n;
    if (row.alg !== null) entry.algs.push(row.alg);
    summary.set(row.user_id, entry);
  }
  for (const entry of summary.values()) entry.algs.sort((x, y) => x - y);
  return summary;
}
