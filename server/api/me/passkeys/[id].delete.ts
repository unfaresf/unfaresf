import z from 'zod';
import { manageOwnPasskeys } from '../../../../shared/utils/abilities';
import { deletePasskey, passkeyOwner } from '../../../utils/passkeys';

const paramsSchema = z.object({
  id: z.string().min(1).transform((id) => decodeURIComponent(id)),
});

export default defineEventHandler(async (event) => {
  const { id } = await getValidatedRouterParams(event, paramsSchema.parse);
  const session = await getUserSession(event);

  await authorizeRequest(event, manageOwnPasskeys, passkeyOwner(id));
  const userId = session.user?.id;
  if (userId === undefined) throw createError({ statusCode: 401, statusMessage: 'Unauthenticated' }); // unreachable: authorizeRequest already rejected

  const result = deletePasskey(userId, id);
  if (result === 'not-found') {
    throw createError({ statusCode: 404, statusMessage: 'Passkey not found' });
  }
  if (result === 'last') {
    throw createError({ statusCode: 409, statusMessage: "You can't remove your only passkey" });
  }
  // Every session that signed in with the removed passkey is now signed out
  // (server/plugins/authorization-resolver.ts), but not this one: drop its
  // credentialId. setUserSession would merge and keep it, so replace instead.
  if (id === session.secure?.credentialId) {
    await replaceUserSession(event, { user: session.user, loggedInAt: session.loggedInAt });
  }
  setResponseStatus(event, 204);
});
