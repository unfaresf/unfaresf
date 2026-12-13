import { eq } from 'drizzle-orm';
import { credentials, users } from '../../../db/schema';
import { DB as db } from '../../sqlite-service';
import { storeChallenge, getChallenge } from '../../utils/webauthn-challenges';

export default defineWebAuthnAuthenticateEventHandler({
  storeChallenge,
  getChallenge,
  async getCredential(event, credentialId) {
    const rows = await db
      // Explicit columns: a bare select() would also request the newer metadata
      // columns, which don't exist until the post-deploy migration has run.
      .select({
        userId: credentials.userId,
        id: credentials.id,
        publicKey: credentials.publicKey,
        counter: credentials.counter,
        backedUp: credentials.backedUp,
        transports: credentials.transports,
      })
      .from(credentials)
      .where(eq(credentials.id, credentialId))

    const [credential] = rows;
    // The credential trying to authenticate is not registered, so there is no account to log in to
    if (!credential)
      throw createError({ status: 400, message: 'Credential not found' })

    return {
      ...credential,
      backedUp: Boolean(credential.backedUp),
      transports: JSON.parse(credential.transports),
    }
  },
  async onSuccess(event, { credential, authenticationInfo }) {
    const rows = await db
      .select({ userName: users.userName, id: users.id, roles: users.roles })
      .from(credentials)
      .innerJoin(users, eq(users.id, credentials.userId))
      .where(eq(credentials.id, credential.id));

      const [user] = rows;
    if (!user)
      throw createError({ status: 400, message: 'Credential not found' })

    // Update the counter
    await db
      .update(credentials)
      .set({ counter: authenticationInfo.newCounter, lastUsedAt: new Date() })
      .where(eq(credentials.id, credential.id));

    await setUserSession(event, {
      user: {
        id: user.id,
        userName: user.userName,
        roles: JSON.parse(user.roles),
      },
      loggedInAt: Date.now(),
      secure: { credentialId: credential.id },
    });
  },
})