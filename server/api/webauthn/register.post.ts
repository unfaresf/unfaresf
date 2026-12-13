// server/api/webauthn/register.post.ts
import { and, eq, sql, between } from 'drizzle-orm';
import { users, credentials, invites, Roles, type InsertUser, type SelectUser, type InsertCredential } from '../../../db/schema';
import { DB as db } from '../../sqlite-service';
import { validate as uuidValidate } from 'uuid';
import type { WebAuthnCredential } from '#auth-utils';
import { LEGACY_SUPPORTED_ALGORITHM_IDS } from '../../utils/webauthn';
import { algFromPublicKey } from '../../utils/passkey-algorithms';
import { storeChallenge, getChallenge } from '../../utils/webauthn-challenges';

const insertUser = db.$client.prepare<InsertUser, SelectUser>('INSERT INTO users (username, roles) VALUES (@userName, @roles) RETURNING *');
// created_at is set in SQL (unixepoch()), so it is not a parameter.
type InsertCredentialParams = Pick<InsertCredential, 'userId' | 'id' | 'publicKey' | 'counter' | 'backedUp' | 'transports'> & {
  alg: number;
  aaguid: string | null;
};
const insertCredential = db.$client.prepare<InsertCredentialParams, void>('INSERT INTO credentials (user_id, id, public_key, counter, backed_up, transports, alg, aaguid, created_at) VALUES (@userId, @id, @publicKey, @counter, @backedUp, @transports, @alg, @aaguid, unixepoch())');
type numberBoolean = 1 | 0;
const updateInvite = db.$client.prepare<[numberBoolean, string], void>('UPDATE invites SET used = ? WHERE id = ?');

export default defineWebAuthnRegisterEventHandler({
  storeChallenge,
  getChallenge,
  getOptions: () => ({ supportedAlgorithmIDs: LEGACY_SUPPORTED_ALGORITHM_IDS }),
  // optional
  async validateUser(signUpBody, event) {
    // bonus: check if the user is already authenticated to link a credential to his account
    // We first check if the user is already authenticated by getting the session
    // And verify that the email is the same as the one in session
    const session = await getUserSession(event)
    if (session.user && session.user.userName !== signUpBody.userName) {
      throw createError({ status: 400, message: 'Username does not match current session' })
    }

    const { inviteId, userName } = signUpBody;

    if (!uuidValidate(inviteId)) {
      throw createError({ status: 400, message: 'Invalid invite' });
    }

    let dbInvites = await db.select().from(invites).where(
      and(
        eq(invites.id, `${inviteId}`),
        eq(invites.used, false),
        between(invites.createdAt, sql`(unixepoch() - 86400)`, sql`unixepoch()`),
      )
    );

    const { signUpKey } = useRuntimeConfig();
    if (!dbInvites.length && signUpKey !== inviteId) {
      throw createError({ status: 400, message: 'Invalid invite' });
    }

    let existingUser = await db.select().from(users).where(eq(users.userName, userName));
    if (existingUser.length) {
      throw createError({ status: 400, message: 'User already exists' });
    }

    return {
      userName,
      inviteId,
      roles: [Roles.Admin]
    };
  },
  async onSuccess(event, { credential, user }) {
    // The credential creation has been successful
    // We need to create a user if it does not exist
    const { signUpKey } = useRuntimeConfig();

    // are they using the root env var sign up key?
    const usingSignUpKey = user.inviteId === signUpKey;

    // Get the user from the database
    let dbUser = await db.query.users.findFirst({where: eq(users.userName, user.userName)});

    (db.$client.transaction((user:{ userName: string; inviteId: unknown; roles: Roles[]; }, credential:WebAuthnCredential) => {
      let userId = dbUser?.id;

      if (!userId) {
        // Store new user in database
        // If using the env var sign up key, give admin permissions
        const insertResult = insertUser.run({
          ...user,
          roles: JSON.stringify(usingSignUpKey ? [Roles.Admin, Roles.Editor] : [Roles.Editor]),
        });
        userId = Number(insertResult.lastInsertRowid);
      }

      // we now need to store the credential in our database and link it to the user
      insertCredential.run({
        userId: userId,
        id: credential.id,
        publicKey: credential.publicKey,
        counter: credential.counter,
        backedUp: credential.backedUp ? 1 : 0,
        transports: JSON.stringify(credential.transports ?? []),
        alg: algFromPublicKey(credential.publicKey),
        aaguid: credential.aaguid ?? null,
      });

      if (typeof user.inviteId === 'string' && !usingSignUpKey) {
        updateInvite.run(1, user.inviteId);
      }
    }))(user, credential);

    // retreiving the new user
    dbUser = await db.query.users.findFirst({where: eq(users.userName, user.userName)});

    if (dbUser) {
      // Set the user session
      await setUserSession(event, {
        user: {
          id: dbUser.id,
          userName: dbUser.userName,
          roles: JSON.parse(dbUser.roles),
        },
        loggedInAt: Date.now(),
        secure: { credentialId: credential.id },
      })
    } else {
      throw new Error('unable to register new user');
    }

  },
})