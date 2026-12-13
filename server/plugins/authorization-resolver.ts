import { credentialExists } from '../utils/passkeys'

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('request', async (event) => {
    event.context.$authorization = {
      resolveServerUser: async () => {
        const session = await getUserSession(event)
        const user = session.user
        if (!user) return null
        // A session ends when the passkey it signed in with is removed. Clearing
        // it here expires the cookie on this response; authorizeRequest then
        // answers 401 and the client's $api guard signs out. Sessions from
        // before credentialId was recorded have none and are unaffected.
        const credentialId = session.secure?.credentialId
        if (credentialId && (user.id === undefined || !credentialExists(user.id, credentialId))) {
          await clearUserSession(event)
          return null
        }
        return user
      },
    }
  })
})
