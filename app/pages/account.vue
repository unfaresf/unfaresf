<template>
  <UCard as="section" aria-labelledby="passkeys-heading" class="mt-6">
    <template #header>
      <h1 id="passkeys-heading" class="text-lg">Your passkeys</h1>
    </template>

    <!-- The list loads client-side (server: false). Keyed on isAwaitingData so the
         server render and the browser's first (hydrating) render match; once
         loaded, a refresh keeps the list on screen. -->
    <div v-if="!passkeys && isAwaitingData(status)" class="flex flex-col items-center justify-center px-6 py-14 sm:px-14">
      <UIcon name="i-heroicons-arrow-path-20-solid" class="w-6 h-6 mx-auto text-dimmed mb-4 animate-spin" />
      <p class="text-sm text-center text-highlighted">Loading...</p>
    </div>
    <div v-else-if="!passkeys" class="flex flex-col items-center justify-center px-6 py-14 sm:px-14">
      <UIcon name="i-heroicons-exclamation-triangle" class="w-6 h-6 mx-auto text-dimmed mb-4" />
      <p class="text-sm text-center text-highlighted">Error retrieving passkeys</p>
    </div>
    <div v-else class="flex flex-col gap-4">
      <UAlert
        v-if="passkeys.length === 1"
        color="warning"
        variant="subtle"
        icon="i-heroicons-exclamation-triangle"
        title="Add a passkey on another device so you don't get locked out."
      />
      <ul class="divide-y divide-default">
        <li
          v-for="passkey in passkeys"
          :key="passkey.id"
          class="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <form
            v-if="editingId === passkey.id"
            class="flex flex-1 flex-wrap items-center gap-2"
            @submit.prevent="saveRename(passkey.id)"
          >
            <UInput
              v-model="editName"
              aria-label="Passkey name"
              :maxlength="MAX_NAME_LENGTH"
              required
              autofocus
              class="flex-1 min-w-40"
            />
            <UButton type="submit" label="Save" :loading="saving" :disabled="!editName.trim()" />
            <UButton label="Cancel" color="neutral" variant="ghost" :disabled="saving" @click="editingId = null" />
          </form>
          <template v-else>
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="font-medium truncate">{{ passkey.name ?? 'Passkey' }}</span>
                <UBadge v-if="passkey.current" label="This device" color="primary" variant="subtle" size="sm" />
              </div>
              <p class="text-sm text-muted">{{ passkey.algLabel }}</p>
              <p class="text-sm text-muted">
                {{ passkey.createdAt ? `Added ${formatDate(passkey.createdAt)}` : 'Added before tracking' }}
                ·
                {{ passkey.lastUsedAt ? `Last used ${formatDate(passkey.lastUsedAt)}` : 'Not used since tracking began' }}
              </p>
            </div>
            <div class="flex shrink-0 gap-2">
              <UButton
                label="Rename"
                icon="i-heroicons-pencil-square"
                color="neutral"
                variant="outline"
                size="sm"
                @click="startRename(passkey)"
              />
              <UButton
                label="Remove"
                icon="i-heroicons-trash"
                color="error"
                variant="outline"
                size="sm"
                :disabled="passkeys.length <= 1"
                @click="askRemove(passkey)"
              />
            </div>
          </template>
        </li>
      </ul>
    </div>

    <template #footer>
      <form class="flex flex-col gap-2 sm:flex-row sm:items-end" @submit.prevent="addPasskey">
        <UFormField label="Passkey name" hint="Optional" class="flex-1">
          <UInput v-model="newName" :maxlength="MAX_NAME_LENGTH" class="w-full" />
        </UFormField>
        <UButton type="submit" label="Add passkey" icon="i-heroicons-plus" :loading="adding" />
      </form>
    </template>
  </UCard>

  <UModal
    v-model:open="removeOpen"
    title="Remove this passkey?"
    :description="removeDescription"
  >
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="outline" :disabled="removing" @click="removeOpen = false" />
        <UButton label="Remove passkey" color="error" :loading="removing" @click="confirmRemove" />
      </div>
    </template>
  </UModal>
</template>

<script lang="ts" setup>
import { sendSignal } from '@simplewebauthn/browser';
import { isAuthStatus, reportNonAuthError } from '~/composable/apiErrorToast';
import { isAwaitingData } from '~/composable/fetchStatus';

definePageMeta({
  middleware: ['auth'],
});

useHead({
  title: 'UnfareSF - Your passkeys',
});

// Matches the server: PATCH /api/me/passkeys/[id] accepts 1–64 characters and
// POST /api/webauthn/add truncates to 64.
const MAX_NAME_LENGTH = 64;

const { $api } = useNuxtApp();
const { user } = useUserSession();
const { register } = useWebAuthn({ registerEndpoint: '/api/webauthn/add' });
const toast = useToast();

const { data: passkeys, status, refresh } = await useLazyApiFetch('/api/me/passkeys', {
  server: false,
  onResponseError: reportNonAuthError,
});
type Passkey = NonNullable<typeof passkeys.value>[number];

// Client-only data (server: false), so the browser's locale can't cause a
// hydration mismatch.
function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });
}

function toastError(err: any) {
  toast.add({
    color: 'error',
    title: err.data?.message || err.message,
  });
}

const newName = ref('');
const adding = ref(false);

async function addPasskey() {
  const userName = user.value?.userName;
  if (adding.value || !userName) return;
  adding.value = true;
  try {
    const passkeyName = newName.value.trim();
    await register({ userName, ...(passkeyName ? { passkeyName } : {}) });
    newName.value = '';
    await refresh();
  } catch (err: any) {
    toastError(err);
  } finally {
    adding.value = false;
  }
}

const editingId = ref<string | null>(null);
const editName = ref('');
const saving = ref(false);

function startRename(passkey: Passkey) {
  editingId.value = passkey.id;
  editName.value = passkey.name ?? '';
}

async function saveRename(id: string) {
  const name = editName.value.trim();
  if (saving.value || !name) return;
  saving.value = true;
  try {
    await $api(`/api/me/passkeys/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { name },
    });
    editingId.value = null;
    await refresh();
  } catch (err: any) {
    if (isAuthStatus(err)) return; // 401 handled by the global guard; 403 not ours to toast
    toastError(err);
  } finally {
    saving.value = false;
  }
}

const removeOpen = ref(false);
const removeTarget = ref<Passkey | null>(null);
const removing = ref(false);

// Removing a passkey signs out every other session that used it, but the server
// keeps this one signed in when it removes its own (`current`) passkey.
const removeDescription = computed(() => {
  const removed = `${removeTarget.value?.name ?? 'Passkey'} will no longer sign you in to UnfareSF.`;
  return removeTarget.value?.current
    ? `${removed} You'll stay signed in here, but next time you'll need another passkey to sign in on this device.`
    : removed;
});

function askRemove(passkey: Passkey) {
  removeTarget.value = passkey;
  removeOpen.value = true;
}

async function confirmRemove() {
  const target = removeTarget.value;
  if (removing.value || !target) return;
  removing.value = true;
  try {
    await $api(`/api/me/passkeys/${encodeURIComponent(target.id)}`, { method: 'DELETE' });
  } catch (err: any) {
    if (!isAuthStatus(err)) { // 401 handled by the global guard; 403 not ours to toast
      toastError(err);
      await refresh();
    }
    return;
  } finally {
    removing.value = false;
    removeOpen.value = false;
  }
  await refresh();
  // Best effort: ask the browser to hide the removed passkey from its
  // authenticator. Browsers without the Signal API throw.
  try {
    await sendSignal({ signalName: 'unknownCredential', rpID: location.hostname, credentialID: target.id });
  } catch { /* unsupported or refused: nothing to do */ }
}
</script>
