import { it, expect, describe } from 'vitest';
import type { RequestEvent } from 'nuxt/server';
import { storeChallenge, getChallenge } from './webauthn-challenges';

// The helpers don't touch the event; they only use the shared DB.
const event = {} as RequestEvent;

describe('webauthn challenges', () => {
  it('returns a stored challenge for its attempt', async () => {
    await storeChallenge(event, 'challenge-a', 'attempt-roundtrip');
    expect(await getChallenge(event, 'attempt-roundtrip')).toBe('challenge-a');
  });

  it('consumes the challenge: a second get rejects with 400 "Challenge expired"', async () => {
    await storeChallenge(event, 'challenge-b', 'attempt-consume');
    await getChallenge(event, 'attempt-consume');
    await expect(getChallenge(event, 'attempt-consume')).rejects.toMatchObject({
      statusCode: 400,
      message: 'Challenge expired',
    });
  });

  it('rejects an attempt that was never stored', async () => {
    await expect(getChallenge(event, 'attempt-unknown')).rejects.toMatchObject({ statusCode: 400 });
  });
});
