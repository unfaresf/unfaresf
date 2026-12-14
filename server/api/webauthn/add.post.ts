// server/api/webauthn/add.post.ts
// Registers another passkey for the signed-in user (sign-up is register.post.ts).
import type { H3Event } from 'h3';
import type { AuthenticatorTransport } from '@simplewebauthn/server';
import { manageOwnPasskeys } from '../../../shared/utils/abilities';
import { LEGACY_SUPPORTED_ALGORITHM_IDS } from '../../utils/webauthn';
import { algFromPublicKey } from '../../utils/passkey-algorithms';
import { storeChallenge as storeBaseChallenge, getChallenge as getBaseChallenge } from '../../utils/webauthn-challenges';
import { insertCredential, credentialsForUser } from '../../utils/passkeys';

const MAX_PASSKEY_NAME_LENGTH = 64;

// The challenges table is shared with sign-in and sign-up, keyed only by attemptId.
// Namespacing the key by the add ceremony and the session user means a challenge
// minted elsewhere (or for another user) is 'Challenge expired' here.
async function challengeKey(event: Parameters<typeof storeBaseChallenge>[0], attemptId: string) {
  const session = await getUserSession(event);
  const userId = session.user?.id;
  if (userId === undefined) throw createError({ status: 401, message: 'Unauthenticated' });
  return `add:${userId}:${attemptId}`;
}
const storeChallenge: typeof storeBaseChallenge = async (event, challenge, attemptId) =>
  storeBaseChallenge(event, challenge, await challengeKey(event, attemptId));
const getChallenge: typeof getBaseChallenge = async (event, attemptId) =>
  getBaseChallenge(event, await challengeKey(event, attemptId));

export default defineWebAuthnRegisterEventHandler({
  storeChallenge,
  getChallenge,
  getOptions: () => ({ supportedAlgorithmIDs: LEGACY_SUPPORTED_ALGORITHM_IDS }),
  // Runs for both the options (verify: false) and verification (verify: true) requests.
  async validateUser(body, event) {
    const session = await getUserSession(event);
    // 401 with no session; the ability compares the session user to itself.
    // nuxt-auth-utils types the event as RequestEvent; at runtime it is the H3Event.
    await authorizeRequest(event as unknown as H3Event, manageOwnPasskeys, session.user?.id ?? null);
    const sessionUser = session.user;
    if (sessionUser?.id === undefined) throw createError({ status: 401, message: 'Unauthenticated' }); // unreachable: authorizeRequest already rejected
    if (sessionUser.userName !== body.userName) {
      throw createError({ status: 400, message: 'Username does not match current session' });
    }
    const rawName = typeof body.passkeyName === 'string' ? body.passkeyName.trim().slice(0, MAX_PASSKEY_NAME_LENGTH).trim() : '';
    return {
      userName: sessionUser.userName,
      userId: sessionUser.id,
      passkeyName: rawName || null,
    };
  },
  // Only receives the userName, so look the credentials up by the session's user id.
  async excludeCredentials(event) {
    const session = await getUserSession(event);
    const userId = session.user?.id;
    if (userId === undefined) throw createError({ status: 401, message: 'Unauthenticated' });
    return credentialsForUser(userId).map((c) => ({
      id: c.id,
      transports: c.transports as AuthenticatorTransport[],
    }));
  },
  async onSuccess(_event, { credential, user }) {
    insertCredential({
      userId: user.userId,
      id: credential.id,
      publicKey: credential.publicKey,
      counter: credential.counter,
      backedUp: credential.backedUp,
      transports: credential.transports ?? [],
      alg: algFromPublicKey(credential.publicKey),
      aaguid: credential.aaguid ?? null,
      name: user.passkeyName,
    });
    // The session is unchanged: the user is already signed in.
  },
});
