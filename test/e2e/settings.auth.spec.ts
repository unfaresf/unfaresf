import { test, expect } from '@playwright/test'
import { collectHydrationWarnings } from './hydration'

// Auth/admin page. The integration sub-components (and their toggles) render
// after /api/integrations resolves; the section headings are server-rendered.

test('settings page loads with integration controls', async ({ page }) => {
  await page.goto('/settings')
  await expect(page.getByRole('heading', { name: 'Mastodon' })).toBeVisible()
  // UToggle (v2) → USwitch (v3); both expose role="switch".
  await expect(page.locator('[role="switch"]').first()).toBeVisible()
})

// The users table loads client-side (server: false). Its loading state must
// render the same on the server and in the browser's first (hydrating) render.
test('settings page hydrates without mismatches', async ({ page }) => {
  const hydrationWarnings = collectHydrationWarnings(page)
  await page.goto('/settings')
  await expect(page.locator('table tbody tr', { hasText: 'e2e-admin' })).toBeVisible()
  expect(hydrationWarnings).toEqual([])
})
