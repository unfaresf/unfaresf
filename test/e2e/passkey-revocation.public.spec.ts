import { test, expect, type Page } from '@playwright/test'
import { addVirtualAuthenticator, SIGN_UP_KEY, waitForHydratedButton } from './webauthn'

// One user, signed in in two browser contexts with different passkeys:
//   Y (this test's page) signs up with passkey A, then adds B ("Laptop").
//   X (a second context) holds B's exported credential and signs in with it.
// Removing B in Y signs X out. Removing A, the passkey behind Y's own session,
// keeps Y signed in.
//
// The settings spec needs e2e-admin on page 1 of the users table (10 per page,
// newest first). With this user the suite creates 10, so it can't add another.
const USER = 'e2e-revoke'

type ApiPasskey = { id: string; name: string | null; current: boolean }

const onAccount = (url: URL) => url.pathname === '/account'

// The signed-in user, read the way the app reads it. This endpoint doesn't go
// through authorizeRequest, so it only reports no user once the cookie is gone.
async function sessionUserName(page: Page): Promise<string | undefined> {
  const res = await page.request.get('/api/_auth/session')
  return ((await res.json()) as { user?: { userName?: string } }).user?.userName
}

// Confirms the open remove modal and waits for the DELETE it sends.
async function confirmRemove(page: Page) {
  const deleted = page.waitForResponse(
    (r) => r.request().method() === 'DELETE' && new URL(r.url()).pathname.startsWith('/api/me/passkeys/'),
  )
  await page.getByRole('dialog').getByRole('button', { name: 'Remove passkey' }).click()
  expect((await deleted).status()).toBe(204)
}

test('removing a passkey signs out the sessions that used it, except this one', async ({ page, browser }) => {
  test.setTimeout(120_000)
  const passkeys = page.getByRole('region', { name: 'Your passkeys' }).getByRole('listitem')
  const row = (name: string) => passkeys.filter({ has: page.getByText(name, { exact: true }) })
  const removeButton = (name: string) => row(name).getByRole('button', { name: 'Remove', exact: true })
  const addForm = page.locator('form', { has: page.getByRole('button', { name: 'Add passkey' }) })
  const dialog = page.getByRole('dialog')

  // 1. Y signs up with authenticator a (passkey A, listed as "Passkey").
  const a = await addVirtualAuthenticator(page)
  await page.goto(`/sign-up?invite-id=${SIGN_UP_KEY}&redirect=/account`)
  await waitForHydratedButton(page, /sign up/i)
  await page.locator('input[name="username"]').fill(USER)
  await page.getByRole('button', { name: /sign up/i }).click()
  await page.waitForURL(onAccount, { timeout: 30_000 })
  await expect(passkeys).toHaveCount(1)
  await expect(row('Passkey')).toContainText('This device')

  // 2. Swap a for b (the add ceremony excludes A, which a holds) and add B as
  //    "Laptop". Export B for X.
  await a.client.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: a.authenticatorId })
  const b = await addVirtualAuthenticator(page)
  await waitForHydratedButton(page, /add passkey/i)
  await addForm.getByLabel('Passkey name').fill('Laptop')
  await addForm.getByRole('button', { name: 'Add passkey' }).click()
  await expect(passkeys).toHaveCount(2, { timeout: 30_000 })
  const { credentials: exported } = await b.client.send('WebAuthn.getCredentials', { authenticatorId: b.authenticatorId })
  expect(exported).toHaveLength(1)

  const contextX = await browser.newContext({ ignoreHTTPSErrors: true, baseURL: 'https://localhost:3000' })
  try {
    // 3. X signs in with B.
    const x = await contextX.newPage()
    const xAuth = await addVirtualAuthenticator(x)
    await xAuth.client.send('WebAuthn.addCredential', { authenticatorId: xAuth.authenticatorId, credential: exported[0]! })
    await x.goto('/sign-in?redirect=/account')
    await waitForHydratedButton(x, /sign in/i)
    await x.getByRole('button', { name: /sign in/i }).click()
    await x.waitForURL(onAccount, { timeout: 30_000 })
    const before = await x.request.get('/api/me/passkeys')
    expect(before.status()).toBe(200)
    expect(((await before.json()) as ApiPasskey[]).find((p) => p.current)?.name).toBe('Laptop')

    // 4. Y removes B: X's next API call is 401 and clears X's session cookie;
    //    Y is unaffected.
    await removeButton('Laptop').click()
    await expect(dialog).toContainText('Laptop will no longer sign you in to UnfareSF.')
    await expect(dialog).not.toContainText('stay signed in here')
    await confirmRemove(page)
    await expect(passkeys).toHaveCount(1)
    await expect(row('Laptop')).toHaveCount(0)
    await expect(row('Passkey')).toContainText('This device')

    const revoked = await x.request.get('/api/me/passkeys')
    expect(revoked.status()).toBe(401)
    expect(await sessionUserName(x)).toBeUndefined()
    expect((await contextX.cookies()).find((c) => c.name === 'unfare-session')).toBeUndefined()
  } finally {
    await contextX.close()
  }

  // 5. Y adds "Desk" so A isn't its last passkey, then removes A, the passkey
  //    behind its own session: Y stays signed in, with no passkey as this device.
  await addForm.getByLabel('Passkey name').fill('Desk')
  await addForm.getByRole('button', { name: 'Add passkey' }).click()
  await expect(passkeys).toHaveCount(2, { timeout: 30_000 })

  await removeButton('Passkey').click()
  await expect(dialog).toContainText('Passkey will no longer sign you in to UnfareSF.')
  await expect(dialog).toContainText("You'll stay signed in here, but next time you'll need another passkey to sign in on this device.")
  await confirmRemove(page)

  const after = await page.request.get('/api/me/passkeys')
  expect(after.status()).toBe(200)
  const list = (await after.json()) as ApiPasskey[]
  expect(list.map((p) => p.name)).toEqual(['Desk'])
  expect(list.some((p) => p.current)).toBe(false)
  expect(await sessionUserName(page)).toBe(USER)

  await expect(page).toHaveURL(onAccount)
  await expect(passkeys).toHaveCount(1)
  await expect(row('Desk')).toHaveCount(1)
  await expect(page.getByText('This device')).toHaveCount(0)
})
