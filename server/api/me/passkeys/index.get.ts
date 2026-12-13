import { manageOwnPasskeys } from '../../../../shared/utils/abilities';
import { listPasskeys } from '../../../utils/passkeys';

export default defineEventHandler(async (event) => {
  const session = await getUserSession(event);

  await authorizeRequest(event, manageOwnPasskeys, session.user?.id ?? null);
  const userId = session.user?.id;
  if (userId === undefined) throw createError({ statusCode: 401, statusMessage: 'Unauthenticated' }); // unreachable: authorizeRequest already rejected

  return listPasskeys(userId, session.secure?.credentialId);
});
