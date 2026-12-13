<template>
  <div class="grid grid-cols-6 gap-4 mt-4">
    <UCard class="col-span-6 lg:col-span-4 xs:mt-10 md:mt-0">
      <template #header>
        <div class="flex flex-row">
          <div class="basis-3/4">
            <h2 class="text-lg">Reports</h2>
            <p class="text-xs text-neutral-500">
              Recent reports of cop sightings from various platforms.
            </p>
          </div>
          <div class="basis-1/4 ml-auto flex flex-row gap-2 justify-end">
            <UButton
              icon="i-heroicons-arrow-path"
              aria-label="Refresh"
              color="neutral"
              variant="ghost"
              :loading="isAwaitingData(reportsStatus) || isAwaitingData(broadcastsStatus)"
              @click="refreshAll"
            />
            <USelect
              v-model="reviewed"
              :items="reviewedStatuses"
              label-key="name"
              value-key="value"
              @update:model-value="() => (page = 1)"
            />
          </div>
        </div>
      </template>
      <div v-if="unreviewedReports.result && unreviewedReports.result.length">
        <ReportCard
          v-for="report in unreviewedReports.result"
          :report="report"
          @onApprove="openPostModel"
          @onDismiss="dismiss"
        />
      </div>
      <div v-else>
        <p>No recent reports</p>
      </div>
      <template v-if="unreviewedReports.count > limit" #footer>
        <UPagination
          v-model:page="page"
          :items-per-page="limit"
          :total="unreviewedReports.count"
          class="justify-center"
        />
      </template>
    </UCard>
    <UCard class="col-span-6 lg:col-span-2 xs:mt-10 md:mt-0">
      <template #header>
        <h2 class="text-lg">Recent Broadcasts</h2>
        <p class="text-xs text-neutral-500">
          Check recent broadcasts to avoid duplicate messages.
        </p>
      </template>
      <div>
        <ol v-if="broadcasts && broadcasts.result.length">
          <li
            v-for="broadcast in broadcasts.result"
            class="border-default w-full border-b border-solid pb-3 mb-3 last:border-b-0 last:pb-0 last:mb-0"
          >
            {{ broadcast.message }}
            <span class="text-xs italic"
              >{{ formatDistanceToNow(broadcast.createdAt) }} ago</span
            >
          </li>
        </ol>
        <ol v-else>
          <li>No recent broadcasts</li>
        </ol>
      </div>
    </UCard>
  </div>
</template>

<script lang="ts" setup>
import { type SelectReport } from "../../../db/schema";
import { PostModal } from "#components";
import ReportCard from "~/components/report-card.vue";
import { sub, formatDistanceToNow } from "date-fns";
import { asWriteable } from "#shared/types/utils";
import getDateMinusNHours from "#shared/utils/get-date-minus-n-hours";
import { reportNonAuthError, isAuthStatus } from "~/composable/apiErrorToast";
import { isAwaitingData } from "~/composable/fetchStatus";
import { useDocumentVisibility } from "@vueuse/core";

const { $pwa, $api } = useNuxtApp();

definePageMeta({
  middleware: ["auth"],
});

useHead({
  title: "UnfareSF",
});

const reviewedStatuses = asWriteable([
  {
    name: "Old",
    value: "true",
  },
  {
    name: "New",
    value: "false",
  },
] as const);

const reviewed = ref(reviewedStatuses[1].value);
const limit = ref(10);
const page = ref(1);
const disabledRows = ref(new Set());
const overlay = useOverlay();
const postModal = overlay.create(PostModal);
const toast = useToast();
const {
  public: { shiftLength },
} = useRuntimeConfig();

async function dismiss(row: SelectReport) {
  try {
    disabledRows.value.add(row.id);
    await $api(`/api/reports/${row.id}`, {
      method: "PUT",
      body: {
        approved: false,
      },
    });
    await refreshReports();
  } catch (err: any) {
    if (isAuthStatus(err)) return; // 401 handled by the global guard; 403 not ours to toast
    toast.add({
      color: "error",
      title: err.data?.message || err.message,
    });
  } finally {
    disabledRows.value.delete(row.id);
  }
}

async function openPostModel(row: SelectReport) {
  const result = await postModal.open({ report: row });
  if (result?.success) {
    await refreshAll();
  }
}

// refreshReports() and refreshBroadcasts() are two separate useLazyFetch
// instances, so they already update independently of each other; allSettled
// here only means one rejecting can't stop us from awaiting the other to
// completion (useAsyncData's refresh() doesn't actually reject on a fetch
// error, but this stays correct if that ever changes).
async function refreshAll() {
  await Promise.allSettled([refreshReports(), refreshBroadcasts()]);
}

type ReportsGetResp = {
  count: number;
  result: SelectReport[];
};
const {
  data: unreviewedReports,
  status: reportsStatus,
  refresh: refreshReports,
} = await useLazyApiFetch<ReportsGetResp>("/api/reports", {
  server: false,
  query: { page: page, limit: limit, reviewed: reviewed },
  default: () => ({ count: 0, result: [] }),
  watch: [reviewed, page],
  onResponseError(ctx) {
    reportNonAuthError(ctx);
  },
});

// A plain ref, re-assigned in refreshBroadcasts() below right before each
// fetch: a bare `computed(() => getDateMinusNHours(...))` would look
// reactive but has no tracked dependency, so Vue would cache its first
// value forever and the window would still drift on later refreshes.
const broadcastFrom = ref(getDateMinusNHours(shiftLength).toISOString());

const {
  data: broadcasts,
  status: broadcastsStatus,
  refresh: refreshBroadcastsFetch,
} = await useLazyApiFetch(`/api/broadcasts`, {
  server: false,
  // watch: false — refreshBroadcasts() below is the sole trigger. Without
  // this, useFetch's own default reactive watch on `query` would *also*
  // re-fetch as soon as broadcastFrom.value changes, racing the explicit
  // refresh() call below and aborting/duplicating it every time.
  watch: false,
  query: { from: broadcastFrom },
  onResponseError(ctx) {
    reportNonAuthError(ctx);
  },
});

function refreshBroadcasts() {
  broadcastFrom.value = getDateMinusNHours(shiftLength).toISOString();
  return refreshBroadcastsFetch();
}

const documentVisibility = useDocumentVisibility();
watch(documentVisibility, (current, previous) => {
  if (current === "visible" && previous === "hidden") {
    refreshAll();
  }
});

if (import.meta.client) {
  try {
    const registration = $pwa.registration;
    if (registration.value) {
      const notifications = await registration.value.getNotifications({
        tag: "new-report",
      });
      notifications.forEach((notification) => notification.close());
      await navigator.clearAppBadge();
    }
  } catch (err) {
    console.debug("Error attempting to close notifications", err);
  }
}
</script>
