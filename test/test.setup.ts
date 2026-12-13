import { defineComponent } from "vue";
import { mockComponent, mockNuxtImport } from "@nuxt/test-utils/runtime";
import { beforeAll, beforeEach, vi } from "vitest";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

beforeAll(() => {
  mockComponent("RoutesMap", () => {
    return defineComponent({
      default: {
        name: "RoutesMap",
        template: '<div data-testid="mocked-map">Mocked Map</div>',
      },
    });
  });
  mockComponent("Geolocate", () => {
    return defineComponent({
      default: {
        name: "Geolocate",
        template: '<div data-testid="mocked-geolocate">Mocked geolocate</div>',
      },
    });
  });
  // Nuxt UI v3 UTooltip needs a TooltipProvider from <UApp>, which isn't present
  // when mounting components in isolation. Render it as a passthrough so the
  // trigger content (e.g. the relative-time link) still renders.
  mockComponent("UTooltip", () => {
    return defineComponent({
      default: {
        name: "UTooltip",
        // The real UTooltip declares `text` (and other) props; this passthrough
        // does not, so those would fall through as attrs onto a fragment root
        // (`<slot />`) and trigger a Vue "Extraneous non-props attributes"
        // warning. We only render the trigger content, so drop fallthrough attrs.
        inheritAttrs: false,
        template: "<slot />",
      },
    });
  });
});

// @nuxt/test-utils v4 boots Nuxt in a beforeAll, i.e. after test files are
// collected. Server modules that read config at import time (sqlite-service,
// unfareLogger) are imported during collection and would hit "[nuxt] instance
// unavailable". Until the app exists, answer with the runtime config the test
// environment seeded into window.__NUXT__ — the same object Nuxt builds its
// config from once it boots — and defer to the real composable afterwards.
mockNuxtImport("useRuntimeConfig", (original) => {
  return (...args: Parameters<typeof original>) =>
    tryUseNuxtApp() ? original(...args) : (window as any).__NUXT__.config;
});

// Each test file runs in its own isolated Vitest module context, so
// server/sqlite-service instantiates a fresh SQLite connection per file. With
// DB_FILE_NAME=:memory: that is a private, empty in-memory database per file —
// clean isolation with no shared state, which lets test files run in parallel.
//
// Import the singleton lazily: sqlite-service reads useRuntimeConfig() at module
// load, which only works once the Nuxt app exists. @nuxt/test-utils v4 boots
// Nuxt in a beforeAll registered by its own setup file, which is merged in
// *after* this one — so a beforeAll here would run before Nuxt is up. A
// beforeEach runs after every beforeAll, and setup-file hooks run before the
// test file's own beforeEach, so the schema exists before any test queries it.
// This resolves to the same per-file :memory: connection the app code uses —
// a separate :memory: connection would be a different DB.
let migrated = false;
beforeEach(async () => {
  if (migrated) return;
  const { DB } = await import("../server/sqlite-service");
  migrate(DB, { migrationsFolder: "./db/migrations" });
  migrated = true;
});
