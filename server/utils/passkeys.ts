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
  return selectOwned().get(credentialId, userId) ? 'last' : 'not-found';
}
