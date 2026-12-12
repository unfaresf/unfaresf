import { test, expect, type Browser, type Page } from '@playwright/test'
import { addVirtualAuthenticator } from './webauthn'

// Auth project: the Admin+Editor user from test/e2e/global-setup.ts creates the
// invite. Each sign-up then runs in its own fresh, logged-out context with its
// own virtual authenticator: validateUser in server/api/webauthn/register.post.ts
// rejects a sign-up whose userName differs from an existing session's user.

async function openSignUp(browser: Browser, inviteId: string): Promise<Page> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const page = await context.newPage()
  await addVirtualAuthenticator(page)
  await page.goto(`/sign-up?invite-id=${inviteId}`)
  // Wait for the submit button to hydrate (see global-setup.ts): clicking
  // earlier triggers a native GET submit that skips the passkey ceremony.
  await page.waitForFunction(
    () => {
      const btn = document.querySelector('button[type="submit"]') as
        | (HTMLButtonElement & { __vnode?: unknown; __vueParentComponent?: unknown })
        | null
      return !!(btn && (btn.__vueParentComponent || btn.__vnode))
    },
    undefined,
    { timeout: 15_000 },
  )
  return page
}

// The `unfare-session` cookie alone proves nothing: validateUser's
// getUserSession() sets an empty one even for rejected sign-ups.
async function sessionUserName(page: Page): Promise<string | undefined> {
  const res = await page.request.get('/api/_auth/session')
  expect(res.ok()).toBeTruthy()
  return ((await res.json()) as { user?: { userName?: string } }).user?.userName
}

test('an invite can only be used for one sign-up', async ({ page, browser }) => {
  const created = await page.request.post('/api/invite')
  expect(created.ok()).toBeTruthy()
  const { id: inviteId } = (await created.json()) as { id: string }

  const suffix = Date.now()

  // First sign-up with the invite succeeds and sets the session cookie.
  const first = await openSignUp(browser, inviteId)
  await first.locator('input[name="username"]').fill(`invitee-a-${suffix}`)
  const firstVerify = first.waitForResponse(
    (r) => r.url().endsWith('/api/webauthn/register') && r.request().postDataJSON()?.verify === true,
  )
  await first.getByRole('button', { name: /sign up/i }).click()
  expect((await firstVerify).ok()).toBeTruthy()
  expect(await sessionUserName(first)).toBe(`invitee-a-${suffix}`)
  await first.context().close()

  // A second sign-up with the same invite is rejected.
  const second = await openSignUp(browser, inviteId)
  await second.locator('input[name="username"]').fill(`invitee-b-${suffix}`)
  const secondOptions = second.waitForResponse(
    (r) => r.url().endsWith('/api/webauthn/register') && r.request().postDataJSON()?.verify === false,
  )
  await second.getByRole('button', { name: /sign up/i }).click()
  const rejected = await secondOptions
  expect(rejected.status()).toBe(400)
  expect((await rejected.json()).message).toBe('Invalid invite')
  await expect(second.getByText('Invalid invite').first()).toBeVisible()
  expect(await sessionUserName(second)).toBeUndefined()
  await second.context().close()
})
