import type { Page } from '@playwright/test'

// Collects Vue's hydration warnings for a page (the dev server logs one per
// mismatch, plus "Hydration completed but contains mismatches."). Register
// before page.goto so warnings from the initial hydration are caught.
export function collectHydrationWarnings(page: Page): string[] {
  const warnings: string[] = []
  page.on('console', (msg) => {
    const text = msg.text()
    if (/hydration/i.test(text)) warnings.push(text.split('\n').slice(0, 3).join(' | '))
  })
  return warnings
}
