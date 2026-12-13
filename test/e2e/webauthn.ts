import type { CDPSession, Page } from '@playwright/test'

// Matches DB_FILE_NAME in .env.e2e.
export const E2E_DB_FILE = 'db/data/local-e2e.db'

// Matches .env.e2e (see global-setup.ts): the SIGN_UP_KEY as invite-id creates
// a user without an invite row.
export const SIGN_UP_KEY = '7e3717d6-ccc8-444d-a8e7-78e212e842f9'

/**
 * Installs a Chromium CDP virtual authenticator so WebAuthn register/authenticate
 * flows work headlessly. Must be called BEFORE the passkey ceremony on that page.
 *
 * The app configures `residentKey: "required"` (nuxt.config.ts
 * webauthn.register.authenticatorSelection), so the authenticator must support
 * resident keys and auto-pass user verification.
 *
 * Returns the CDP session and the authenticator's id, for tests that export,
 * import or remove credentials (WebAuthn.getCredentials / addCredential /
 * removeVirtualAuthenticator).
 */
export async function addVirtualAuthenticator(page: Page): Promise<{ client: CDPSession; authenticatorId: string }> {
  const client = await page.context().newCDPSession(page)
  await client.send('WebAuthn.enable')
  const { authenticatorId } = await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,       // app requires residentKey: "required"
      hasUserVerification: true,
      isUserVerified: true,       // auto-pass the user-verification gesture
      automaticPresenceSimulation: true,
    },
  })
  return { client, authenticatorId }
}

// Clicking before the button is hydrated does nothing (or, for the sign-up
// form, a native GET submit), so wait for Vue to own it first.
export async function waitForHydratedButton(page: Page, label: RegExp) {
  await page.waitForFunction(
    (source) => {
      const re = new RegExp(source, 'i')
      const btn = [...document.querySelectorAll('button')].find((b) => re.test(b.textContent ?? '')) as
        | (HTMLButtonElement & { __vnode?: unknown; __vueParentComponent?: unknown })
        | undefined
      return !!(btn && (btn.__vueParentComponent || btn.__vnode))
    },
    label.source,
    { timeout: 15_000 },
  )
}
