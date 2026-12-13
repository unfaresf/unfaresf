import { test, expect, type Page } from '@playwright/test'
import Database from 'better-sqlite3'
import { collectHydrationWarnings } from './hydration'
import { addVirtualAuthenticator, E2E_DB_FILE, SIGN_UP_KEY, waitForHydratedButton } from './webauthn'

// One user, three virtual authenticators, in this test's own fresh context:
//   A signs up; its row is then made to look like a passkey from before
//     metadata tracking (all NULLs) and becomes "Phone".
//   B is added from the account page as "Laptop".
//   C holds A's exported credential, so signing in with C proves a pre-tracking
//     passkey still signs in.
//
// Every request counts against the e2e server's rate-limit budget, shared by
// the whole suite (see .env.e2e), so sign-up and sign-in land straight on
// /account through `?redirect=` rather than on the request-heavy default pages,
// and the flow waits on the URL instead of polling the session.
const USER = 'e2e-passkeys'

const onAccount = (url: URL) => url.pathname === '/account'

async function signIn(page: Page) {
  await page.context().clearCookies()
  await page.goto('/sign-in?redirect=/account')
  await waitForHydratedButton(page, /sign in/i)
  await page.getByRole('button', { name: /sign in/i }).click()
  // Only a successful sign-in navigates on to /account (the auth middleware
  // would send a signed-out user back to /sign-in).
  await page.waitForURL(onAccount, { timeout: 30_000 })
}

test('a user lists, adds, renames and removes their passkeys', async ({ page }) => {
  test.setTimeout(120_000)
  const hydrationWarnings = collectHydrationWarnings(page)
  const passkeys = page.getByRole('region', { name: 'Your passkeys' }).getByRole('listitem')
  const row = (name: string) => passkeys.filter({ has: page.getByText(name, { exact: true }) })
  const removeButton = (name: string) => row(name).getByRole('button', { name: 'Remove', exact: true })
  const nudge = page.getByText("Add a passkey on another device so you don't get locked out.")

  // 1. Authenticator A signs up.
  const a = await addVirtualAuthenticator(page)
  await page.goto(`/sign-up?invite-id=${SIGN_UP_KEY}&redirect=/account`)
  await waitForHydratedButton(page, /sign up/i)
  await page.locator('input[name="username"]').fill(USER)
  await page.getByRole('button', { name: /sign up/i }).click()
  await page.waitForURL(onAccount, { timeout: 30_000 })

  // 2. Make A's passkey look like one registered before tracking began, then
  //    load /account afresh (server-rendered, then hydrated).
  const db = new Database(E2E_DB_FILE)
  try {
    const { changes } = db
      .prepare(
        `UPDATE credentials SET name = NULL, aaguid = NULL, created_at = NULL, last_used_at = NULL
         WHERE user_id = (SELECT id FROM users WHERE username = ?)`,
      )
      .run(USER)
    expect(changes).toBe(1)
  } finally {
    db.close()
  }

  const res = await page.goto('/account')
  expect(res?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Your passkeys' })).toBeVisible()
  await expect(passkeys).toHaveCount(1)
  await expect(row('Passkey')).toContainText('Added before tracking')
  await expect(row('Passkey')).toContainText('Not used since tracking began')
  await expect(row('Passkey')).toContainText('This device')
  await expect(row('Passkey')).toContainText(/EdDSA|ES256|RS256/)
  await expect(nudge).toBeVisible()
  await expect(removeButton('Passkey')).toBeDisabled()

  // 3. Keep A's credential for step 7, then swap A for B.
  const { credentials: exported } = await a.client.send('WebAuthn.getCredentials', { authenticatorId: a.authenticatorId })
  expect(exported).toHaveLength(1)
  await a.client.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: a.authenticatorId })
  const b = await addVirtualAuthenticator(page)

  // 4. Add B's passkey as "Laptop".
  const addForm = page.locator('form', { has: page.getByRole('button', { name: 'Add passkey' }) })
  await waitForHydratedButton(page, /add passkey/i)
  await addForm.getByLabel('Passkey name').fill('Laptop')
  await addForm.getByRole('button', { name: 'Add passkey' }).click()
  await expect(passkeys).toHaveCount(2, { timeout: 30_000 })
  await expect(row('Laptop')).toContainText(/Added (?!before tracking)\S/)
  await expect(row('Laptop')).toContainText('Not used since tracking began')
  await expect(row('Laptop')).not.toContainText('This device')
  await expect(nudge).toBeHidden()

  // 5. Rename the first row (A's, sorted first by its NULL created_at).
  const first = passkeys.first()
  await expect(first).toContainText('Passkey')
  await first.getByRole('button', { name: 'Rename' }).click()
  await first.getByLabel('Passkey name').fill('Phone')
  await first.getByRole('button', { name: 'Save' }).click()
  await expect(row('Phone')).toHaveCount(1)
  await expect(row('Passkey')).toHaveCount(0)

  // 6. Sign in with B: Laptop is this device.
  await signIn(page)
  await expect(passkeys).toHaveCount(2)
  await expect(row('Laptop')).toContainText('This device')
  await expect(row('Laptop')).toContainText(/Last used \S/)
  await expect(row('Phone')).not.toContainText('This device')

  // 7. Swap B for C, which holds A's exported credential, and sign in: the
  //    pre-tracking passkey still signs in and is this device.
  await b.client.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: b.authenticatorId })
  const c = await addVirtualAuthenticator(page)
  await c.client.send('WebAuthn.addCredential', { authenticatorId: c.authenticatorId, credential: exported[0]! })
  await signIn(page)
  await expect(passkeys).toHaveCount(2)
  await expect(row('Phone')).toContainText('This device')
  await expect(row('Phone')).toContainText('Added before tracking')
  await expect(row('Phone')).toContainText(/Last used \S/)
  await expect(row('Laptop')).not.toContainText('This device')

  // 8. Remove Laptop: one passkey left, which can't be removed.
  await removeButton('Laptop').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove passkey' }).click()
  await expect(passkeys).toHaveCount(1)
  await expect(row('Laptop')).toHaveCount(0)
  await expect(removeButton('Phone')).toBeDisabled()
  await expect(nudge).toBeVisible()

  // 9. The server refuses to remove the last passkey too.
  const list = (await (await page.request.get('/api/me/passkeys')).json()) as { id: string; name: string | null }[]
  expect(list.map((p) => p.name)).toEqual(['Phone'])
  const del = await page.request.delete(`/api/me/passkeys/${encodeURIComponent(list[0]!.id)}`)
  expect(del.status()).toBe(409)

  // 10. Neither /account nor the sign-up/sign-in pages on the way hydrated
  //     with mismatches.
  expect(hydrationWarnings).toEqual([])
})
