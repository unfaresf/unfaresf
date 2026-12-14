import type { RequestEvent } from 'nuxt/server';
import { createError } from 'h3';
import { eq } from 'drizzle-orm';
import { challenges } from '../../db/schema';
import { DB as db } from '../sqlite-service';

// WebAuthn challenges are stored per attempt so sign-up and sign-in can verify
// them on the follow-up request.
export async function storeChallenge(_event: RequestEvent, challenge: string, attemptId: string): Promise<void> {
  await db.insert(challenges).values({
    id: attemptId,
    challenge,
  });
}

// Single use: the row is deleted as it is read.
export async function getChallenge(_event: RequestEvent, attemptId: string): Promise<string> {
  const row = (await db
    .delete(challenges)
    .where(eq(challenges.id, attemptId))
    .returning({ challenge: challenges.challenge }))[0];

  if (!row) {
    throw createError({ status: 400, message: 'Challenge expired' });
  }

  return row.challenge;
}
