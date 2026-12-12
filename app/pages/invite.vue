<template>
  <UCard class="mt-10">
    <p class="mb-4">Click the "Generate Invite" button to get an invite link. Share it privately with the person you want to add. It can only be used once and will expire after 24 hours.</p>
    <UFieldGroup size="xl" orientation="horizontal" class="mb-4">
      <UButton
        @click=getInvite
        label="Generate Invite"
        size="xl"
      />
      <UInput disabled placeholder="example.com" v-model="inviteURL" />
      <UButton icon="i-heroicons-clipboard-document" color="neutral" @click="copyToClipboard" :disabled="!inviteURL"/>
    </UFieldGroup>
  </UCard>
</template>

<script lang="ts" setup>
import { isAuthStatus } from '~/composable/apiErrorToast';
const { $api } = useNuxtApp();

const inviteURL = ref('');

definePageMeta({
  middleware: ['auth']
});

useHead({
  title: 'UnfareSF - Invite'
});

async function getInvite() {
  try {
    const res = await $api('/api/invite', {
      method: 'POST'
    });
    const currentUrl = useRequestURL();
    inviteURL.value = `${currentUrl.origin}/sign-up?invite-id=${res.id}`;
  } catch (err: any) {
    if (isAuthStatus(err)) return; // 401 handled by the global guard; 403 not ours to toast
    useToast().add({
      color: 'error',
      title: 'Error creating invite',
      description: err.message
    });
  }
}

async function copyToClipboard() {
  return navigator.clipboard.writeText(inviteURL.value);
}
</script>