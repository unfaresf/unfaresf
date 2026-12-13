import z from 'zod';
import { manageOwnPasskeys } from '../../../../shared/utils/abilities';
import { passkeyOwner, renamePasskey } from '../../../utils/passkeys';

const paramsSchema = z.object({
  id: z.string().min(1).transform((id) => decodeURIComponent(id)),
});
const bodySchema = z.object({
  name: z.string().trim().min(1).max(64),
});

export default defineEventHandler(async (event) => {
  const { id } = await getValidatedRouterParams(event, paramsSchema.parse);
  const { name } = await readValidatedBody(event, bodySchema.parse);
  const session = await getUserSession(event);

  await authorizeRequest(event, manageOwnPasskeys, passkeyOwner(id));
  const userId = session.user?.id;
  if (userId === undefined) throw createError({ statusCode: 401, statusMessage: 'Unauthenticated' }); // unreachable: authorizeRequest already rejected

  if (!renamePasskey(userId, id, name)) {
    throw createError({ statusCode: 404, statusMessage: 'Passkey not found' });
  }
  setResponseStatus(event, 204);
});
