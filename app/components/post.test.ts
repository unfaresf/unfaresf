import { vi, it, expect } from "vitest";
import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import { createError, readBody, type HTTPMethod } from "h3";
import { Post, ReportSummary, ReportForm } from "#components";
import type { SelectReport } from "../../db/schema";
import { faker } from "@faker-js/faker";

// The component fetches through the app's guarded `$api`
// (app/plugins/api-auth-guard.ts), so assert on what the endpoint receives
// rather than spying on one particular fetch instance.
function recordRequests(url: string, method: HTTPMethod, respond: () => unknown = () => null) {
  const bodies: unknown[] = [];
  const unregister = registerEndpoint(url, {
    method,
    handler: async (event) => {
      bodies.push(await readBody(event));
      return respond();
    },
  });
  return { bodies, unregister };
}

const mockReport: SelectReport = {
  id: 123,
  // 4:00 AM Pacific, pinned as an instant so it renders the same anywhere.
  createdAt: new Date("2025-05-15T11:00:00Z"),
  source: "internal",
  uri: null,
  reviewedAt: null,
  route: {
    routeId: "123",
    routeShortName: "22",
    routeLongName: "22",
    agencyId: "123",
    agencyName: "Muni",
    direction: "south",
    headsign: "Downtown",
  },
  stop: {
    stopId: "123",
    stopName: "Mission",
    direction: "south",
  },
  direction: {
    routeId: "123",
    directionId: null,
    direction: "south",
  },
  passenger: null,
  message: null,
};

it("post should show the report summary", async () => {
  const component = await mountSuspended(Post, {
    props: {
      report: mockReport,
    },
  });
  expect(component.findComponent(ReportSummary).isVisible()).toBe(true);
});

it("should show internal report broadcast form if report is from internal source", async () => {
  const component = await mountSuspended(Post, {
    props: {
      report: mockReport,
    },
  });
  expect(component.find("#external-source-broadcast-form").exists()).toBe(
    false
  );
});

// it('should show external report broadcast form if report is from mastodon source', async () => {
//   const component = await mountSuspended(Post, {
//     props: {
//       report: {
//         id: 123,
//         createdAt: new Date("May 15, 2025 04:00:00"),
//         source: 'mastodon',
//         uri: null,
//         reviewedAt: null,
//         route: null,
//         stop: null,
//         direction: null,
//         passenger: null,
//         message: faker.word.words(5)
//       }
//     }
//   });
//   expect(component.find('#external-source-broadcast-form').exists()).toBe(true);
// });

const externalReport: SelectReport = {
  id: 456,
  // 4:00 AM Pacific, pinned as an instant so it renders the same anywhere.
  createdAt: new Date("2025-05-15T11:00:00Z"),
  source: "mastodon",
  uri: null,
  reviewedAt: null,
  route: null,
  stop: {
    stopId: "123",
    stopName: "Mission",
    direction: "south",
  },
  direction: null,
  passenger: null,
  message: faker.word.words(8),
};

it("should show the report form for an unreviewed external-source report", async () => {
  const component = await mountSuspended(Post, {
    props: {
      report: externalReport,
    },
  });
  expect(component.findComponent(ReportForm).exists()).toBe(true);
});

it("should not show the report form if a broadcast has already been sent", async () => {
  const component = await mountSuspended(Post, {
    props: {
      report: { ...externalReport, reviewedAt: new Date() },
    },
  });
  expect(component.findComponent(ReportForm).exists()).toBe(false);
});

it("should mark the report as not approved with the API", async () => {
  const { bodies, unregister } = recordRequests(`/api/reports/${mockReport.id}`, "PUT", () => ({
    id: 123,
    reviewedAt: new Date(),
  }));

  try {
    const component = await mountSuspended(Post, {
      props: {
        report: mockReport,
      },
    });
    await component.find("#post-dismiss-button").trigger("click");
    await flushPromises();

    expect(bodies).toEqual([{ approved: false }]);
  } finally {
    unregister();
  }
});

it("should mark the report as approved with the API", async () => {
  const { bodies, unregister } = recordRequests(`/api/broadcasts`, "POST", () => ({
    id: 123,
    reviewedAt: new Date(),
  }));

  try {
    const component = await mountSuspended(Post, {
      props: {
        report: mockReport,
      },
    });
    await component.find("#broadcast-form-submit-btn").trigger("click");
    await flushPromises();

    expect(bodies).toEqual([
      {
        message: "4:00 AM: Fare inspectors at Mission south",
        reportId: mockReport.id,
      },
    ]);
  } finally {
    unregister();
  }
});

// Values shaped like the ReportForm selects emit them (select/agency.vue,
// select/route.vue, select/stop.vue).
const muni = { agencyId: "muni", agencyName: "Muni" };
const geary = {
  routeId: "r38",
  routeShortName: "38",
  routeLongName: "Geary",
  direction: "east",
  directionId: 0,
  headsign: "Downtown",
};
const powell = { stopId: "s1", stopName: "Powell", direction: "Eastbound", directionId: 0 };

// The form's child selects fetch their options once they render; stub them so
// filling the form never reaches the network.
function registerGtfs() {
  registerEndpoint("/api/gtfs/agencies", () => [muni]);
  registerEndpoint("/api/gtfs/routes", () => [geary]);
  registerEndpoint("/api/gtfs/stops", () => [powell]);
  registerEndpoint("/api/gtfs/stops/search", () => [powell]);
}

// Mount the external report and fill in the review form as a reviewer would.
async function mountReviewedExternalReport() {
  const component = await mountSuspended(Post, {
    props: {
      report: externalReport,
    },
  });
  const form = component.findComponent(ReportForm);
  // Toggling passenger clears route/stop (report-form.vue), so pick it first.
  await form.setValue({ agency: muni, passenger: true });
  await form.setValue({ agency: muni, passenger: true, route: geary, stop: powell });
  return component;
}

it("should broadcast the summary built from the review form, not the scraped message", async () => {
  registerGtfs();
  const broadcasts = recordRequests(`/api/broadcasts`, "POST");
  const reportUpdates = recordRequests(`/api/reports/${externalReport.id}`, "PUT");

  try {
    const component = await mountReviewedExternalReport();

    const summary = "4:00 AM: Fare inspectors on 38 (Downtown) from Powell";
    expect(component.findComponent(ReportSummary).text()).toBe(summary);

    await component.find("#broadcast-form-submit-btn").trigger("click");
    await flushPromises();

    // The reviewed details go with the broadcast, so the server saves both in
    // one transaction rather than marking the report reviewed beforehand.
    expect(broadcasts.bodies).toEqual([
      {
        message: summary,
        reportId: externalReport.id,
        route: geary,
        stop: powell,
        passenger: true,
      },
    ]);
    expect(reportUpdates.bodies).toEqual([]);
    expect(component.emitted("success")).toHaveLength(1);
  } finally {
    broadcasts.unregister();
    reportUpdates.unregister();
  }
});

it("should stay open for a retry when the broadcast fails", async () => {
  registerGtfs();
  const unregister = registerEndpoint(`/api/broadcasts`, {
    method: "POST",
    handler: () => {
      throw createError({ statusCode: 500, statusMessage: "Broadcast failed" });
    },
  });

  try {
    const component = await mountReviewedExternalReport();
    await component.find("#broadcast-form-submit-btn").trigger("click");
    await flushPromises();

    expect(component.emitted("success")).toBeUndefined();
    expect(component.find("#broadcast-form-submit-btn").attributes("disabled")).toBeUndefined();
  } finally {
    unregister();
  }
});

it("should not broadcast an external-source report until the review form is complete", async () => {
  registerGtfs();
  const broadcasts = recordRequests(`/api/broadcasts`, "POST");

  try {
    const component = await mountSuspended(Post, {
      props: {
        report: externalReport,
      },
    });
    await component.findComponent(ReportForm).setValue({ agency: muni, passenger: false });

    expect(component.findComponent(ReportSummary).text()).not.toContain(externalReport.message);
    await component.find("#broadcast-form-submit-btn").trigger("click");
    await flushPromises();

    expect(broadcasts.bodies).toEqual([]);
  } finally {
    broadcasts.unregister();
  }
});
