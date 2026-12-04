import { createServer } from "node:http";
import { onboardingResponse } from "../onboarding/presentation.mjs";
import { regionalDashboardDataForScenario, regionalStationSummaries } from "../../src/app/regional-data.ts";
import {
  activeAlertsResponse,
  delaysResponse,
  mapAuthoritativeActiveAlertsResponse,
  mapAuthoritativeDelaysResponse,
  mapAuthoritativeOverlapResponse,
  mapAuthoritativePlannedClosuresResponse,
  mapAuthoritativeReducedSpeedZonesResponse,
  mapResponse,
  plannedClosuresResponse,
  reducedSpeedZonesResponse,
  stationDetailResponse,
  stationSummariesResponse,
  statusResponse,
  rawAlertsResponse,
  regionalRawAlertsResponse,
  estimatedTrainsResponse,
  regionalEstimatedTrainsResponse,
} from "./api-stub-data.mjs";

const port = Number(process.env.LINEWATCH_STUB_PORT ?? "4174");
let mode = "seeded";
/** "regional-timed-trains" is regional-live with one clock-timed train marker. */
const isRegionalLiveMode = () => mode === "regional-live" || mode === "regional-timed-trains";
/** The timed-trains mode's fixed predicted arrival, so repeated polls agree. */
let timedTrainArrivesAt = null;
let sessionUser = null;
let demoSavedStations = [];
let estimatedTrainMotionAdvanced = false;
let estimatedTrainConnectionDropped = false;

const defaultPushNotificationPreferences = {
  commuteNotificationsEnabled: true,
  plannedClosureNotificationsEnabled: true,
  savedCommutes: {
    currentDisruptions: true,
    plannedClosureReminders: true,
    eventTypes: {
      suspensions: true,
      delays: true,
      reducedSpeedZones: true,
      plannedClosures: true,
      serviceRestored: true,
    },
  },
  lineSubscriptions: {
    lines: [
      { lineId: "line-1", lineNumber: "1", label: "Yonge-University", subscribed: false },
      { lineId: "line-2", lineNumber: "2", label: "Bloor-Danforth", subscribed: false },
      { lineId: "line-4", lineNumber: "4", label: "Sheppard", subscribed: false },
      { lineId: "line-5", lineNumber: "5", label: "Eglinton", subscribed: false },
      { lineId: "line-6", lineNumber: "6", label: "Finch West", subscribed: false },
      { lineId: "regional-br", lineNumber: "BR", label: "Barrie", subscribed: false },
      { lineId: "regional-ki", lineNumber: "KI", label: "Kitchener", subscribed: false },
      { lineId: "regional-le", lineNumber: "LE", label: "Lakeshore East", subscribed: false },
      { lineId: "regional-lw", lineNumber: "LW", label: "Lakeshore West", subscribed: false },
      { lineId: "regional-mi", lineNumber: "MI", label: "Milton", subscribed: false },
      { lineId: "regional-rh", lineNumber: "RH", label: "Richmond Hill", subscribed: false },
      { lineId: "regional-st", lineNumber: "ST", label: "Stouffville", subscribed: false },
      { lineId: "regional-up", lineNumber: "UP", label: "UP Express", subscribed: false },
    ],
    eventTypes: {
      suspensions: true,
      delays: true,
      reducedSpeedZones: true,
      plannedClosures: true,
      serviceRestored: true,
    },
  },
  plannedClosureFollowUp: "smart",
};

let pushPreferences = JSON.parse(JSON.stringify(defaultPushNotificationPreferences));

const defaultSavedCommuteNotificationRule = {
  enabled: true,
  dayMask: 62,
  startMinute: 390,
  endMinute: 570,
  outboundEnabled: true,
  returnEnabled: true,
  eventTypes: {
    suspensions: true,
    delays: true,
    reducedSpeedZones: true,
    plannedClosures: true,
    serviceRestored: true,
  },
  outboundSchedule: {
    dayMask: 62,
    startMinute: 390,
    endMinute: 570,
  },
  returnSchedule: {
    dayMask: 62,
    startMinute: 900,
    endMinute: 1140,
  },
};

const demoUser = {
  id: "user_demo",
  email: "demo@linewatch.local",
  displayName: "Demo Rider",
  demo: true,
};

const verifiedEmailUser = {
  id: "user_1",
  email: "rider@example.com",
  displayName: "Rider",
  demo: false,
  googleLinked: false,
};

const demoOutboundPath = {
  status: "available",
  stationIds: ["stub-station", "stub-eglinton", "stub-davisville", "stub-king", "stub-union"],
  segmentIds: ["stub-line-1-segment", "stub-line-1-eglinton-davisville", "stub-line-1-king-union"],
  segmentHops: [
    {
      segmentId: "stub-line-1-segment",
      lineId: "line-1",
      fromStationId: "stub-station",
      toStationId: "stub-eglinton",
      travelDirection: "forward",
    },
    {
      segmentId: "stub-line-1-eglinton-davisville",
      lineId: "line-1",
      fromStationId: "stub-eglinton",
      toStationId: "stub-davisville",
      travelDirection: "forward",
    },
    {
      segmentId: "stub-line-1-king-union",
      lineId: "line-1",
      fromStationId: "stub-king",
      toStationId: "stub-union",
      travelDirection: "forward",
    },
  ],
  lineIds: ["line-1"],
  transferStationIds: [],
  estimatedTravelSeconds: 780,
  weightSource: "gtfs-scheduled-median",
  summary: "Default scheduled route: 5 stations on Line 1, about 13 min",
};

const demoReturnPath = {
  status: "available",
  stationIds: ["stub-union", "stub-king", "stub-davisville", "stub-eglinton", "stub-station"],
  segmentIds: ["stub-line-1-king-union", "stub-line-1-eglinton-davisville", "stub-line-1-segment"],
  segmentHops: [
    {
      segmentId: "stub-line-1-king-union",
      lineId: "line-1",
      fromStationId: "stub-union",
      toStationId: "stub-king",
      travelDirection: "reverse",
    },
    {
      segmentId: "stub-line-1-eglinton-davisville",
      lineId: "line-1",
      fromStationId: "stub-davisville",
      toStationId: "stub-eglinton",
      travelDirection: "reverse",
    },
    {
      segmentId: "stub-line-1-segment",
      lineId: "line-1",
      fromStationId: "stub-eglinton",
      toStationId: "stub-station",
      travelDirection: "reverse",
    },
  ],
  lineIds: ["line-1"],
  transferStationIds: [],
  estimatedTravelSeconds: 780,
  weightSource: "gtfs-scheduled-median",
  summary: "Default scheduled route: 5 stations on Line 1, about 13 min",
};

const demoOutboundImpact = {
  status: "affected",
  severity: "suspended",
  statusLabel: "Affected now",
  detail: "2 current impacts match this route.",
  matchedImpacts: [
    {
      id: "stub-alert-line-1",
      kind: "suspension",
      status: "current",
      severity: "suspended",
      title: "Stub API signal problem",
      lineId: "line-1",
      lineNumber: "1",
      location: "Stub Station to Stub Terminal",
      displayDirection: "Northbound & Southbound",
      source: "Playwright API stub",
      matchedSegmentIds: ["stub-line-1-segment"],
      matchedStationIds: [],
      startedAt: "2026-06-05T14:30:00Z",
      updatedAt: "2026-06-05T14:35:00Z",
      window: null,
      timingStatus: "active-now",
    },
    {
      id: "stub-active-closure-child-line-1",
      kind: "planned-closure",
      status: "current",
      severity: "major",
      title: "Stub API active planned closure",
      lineId: "line-1",
      lineNumber: "1",
      location: "Stub Station to Stub Terminal",
      displayDirection: "Northbound & Southbound",
      source: "Playwright API stub",
      matchedSegmentIds: ["stub-line-1-segment"],
      matchedStationIds: [],
      startedAt: "2026-06-05T14:30:00Z",
      updatedAt: "2026-06-05T14:35:00Z",
      window: "Active closure window",
      timingStatus: "active-now",
    },
  ],
  travelTimeEstimate: {
    status: "unreliable",
    baselineSeconds: 780,
    estimatedLowSeconds: null,
    estimatedHighSeconds: null,
    extraLowSeconds: null,
    extraHighSeconds: null,
    confidence: "low",
    summary: "Typical commute: about 13 min. Major disruption on this route; travel time is not reliable.",
  },
};

const demoReturnImpact = {
  status: "clear",
  severity: "clear",
  statusLabel: "Clear",
  detail: "No active or planned LineWatch impacts match this route.",
  matchedImpacts: [],
  travelTimeEstimate: {
    status: "standard",
    baselineSeconds: 780,
    estimatedLowSeconds: 780,
    estimatedHighSeconds: 780,
    extraLowSeconds: 0,
    extraHighSeconds: 0,
    confidence: "high",
    summary: "Typical commute: about 13 min. No extra time estimated.",
  },
};

const demoCommutes = [
  {
    id: "commute_demo_finch_union",
    label: "Morning commute",
    originStationId: "stub-station",
    originStationName: "Stub Station",
    destinationStationId: "stub-union",
    destinationStationName: "Union",
    routeLabel: "Stub Station -> Union",
    watchReturnTrip: true,
    outboundLeg: {
      id: "outbound",
      routeLabel: "Stub Station -> Union",
      fromStationId: "stub-station",
      fromStationName: "Stub Station",
      toStationId: "stub-union",
      toStationName: "Union",
      path: demoOutboundPath,
      impact: demoOutboundImpact,
      // Friday 6:30 AM, a day after the smoke clock; the suspension reaches it.
      nextTrip: { startsAt: "2026-06-05T10:30:00Z", endsAt: "2026-06-05T13:30:00Z", allDay: false, impactIds: ["stub-alert-line-1"] },
    },
    returnLeg: {
      id: "return",
      routeLabel: "Union -> Stub Station",
      fromStationId: "stub-union",
      fromStationName: "Union",
      toStationId: "stub-station",
      toStationName: "Stub Station",
      path: demoReturnPath,
      impact: demoReturnImpact,
      nextTrip: { startsAt: "2026-06-04T19:00:00Z", endsAt: "2026-06-04T23:00:00Z", allDay: false, impactIds: [] },
    },
    path: demoOutboundPath,
    impact: demoOutboundImpact,
    notificationRule: defaultSavedCommuteNotificationRule,
    createdAt: "2026-06-05T14:30:00Z",
    updatedAt: "2026-06-05T14:30:00Z",
  },
];

function corsHeaders(request, extra = {}) {
  const origin = request.headers.origin;
  return {
    "access-control-allow-origin": origin ?? "*",
    "access-control-allow-credentials": "true",
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    ...extra,
  };
}

function sendJson(request, response, status, body, extraHeaders = {}) {
  response.writeHead(status, {
    ...corsHeaders(request, extraHeaders),
    "content-type": "application/json",
  });
  response.end(JSON.stringify(process.env.LINEWATCH_ONBOARDING_CAPTURE === "true"
    ? onboardingResponse(body)
    : body));
}

async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) {
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);

  if (request.method === "OPTIONS") {
    response.writeHead(204, corsHeaders(request));
    response.end();
    return;
  }

  if (request.method === "GET" && url.pathname === "/__test/health") {
    sendJson(request, response, 200, { mode });
    return;
  }

  if (request.method === "POST" && url.pathname === "/__test/mode") {
    const body = await readJson(request);
    if (!["seeded", "diagnostics-disabled", "unavailable", "map-authoritative-overlap", "regional-live", "regional-timed-trains"].includes(body.mode)) {
      sendJson(request, response, 400, { error: "Unsupported smoke stub mode" });
      return;
    }
    mode = body.mode;
    timedTrainArrivesAt = null;
    sessionUser = null;
    demoSavedStations = [];
    estimatedTrainMotionAdvanced = false;
    estimatedTrainConnectionDropped = false;
    pushPreferences = JSON.parse(JSON.stringify(defaultPushNotificationPreferences));
    sendJson(request, response, 200, { mode });
    return;
  }

  if (request.method === "POST" && url.pathname === "/__test/train-marker-advance") {
    estimatedTrainMotionAdvanced = true;
    sendJson(request, response, 200, { advanced: true });
    return;
  }

  if (request.method === "POST" && url.pathname === "/__test/train-marker-disconnect") {
    estimatedTrainConnectionDropped = true;
    sendJson(request, response, 200, { connected: false });
    return;
  }

  if (request.method === "POST" && url.pathname === "/__test/train-marker-reconnect") {
    estimatedTrainConnectionDropped = false;
    sendJson(request, response, 200, { connected: true });
    return;
  }

  if (mode === "unavailable" && url.pathname.startsWith("/api/")) {
    sendJson(request, response, 503, { error: "Smoke stub unavailable mode" });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/dashboard" && url.searchParams.get("network") === "ttc") {
    const authoritative = mode === "map-authoritative-overlap";
    const map = authoritative ? mapAuthoritativeOverlapResponse : mapResponse;
    sendJson(request, response, 200, {
      networkId: "ttc",
      availability: "available",
      sourceSystems: ["TTC Live Alerts"],
      message: "Fresh TTC smoke dashboard loaded.",
      map: {
        stations: map.stations,
        segments: map.segments,
        stationNodeImpacts: map.stationNodeImpacts ?? [],
      },
      status: {
        ...statusResponse,
        generatedAt: {
          ...statusResponse.generatedAt,
          live: true,
          lastPoll: "TTC smoke poll",
        },
      },
      activeAlerts: authoritative ? mapAuthoritativeActiveAlertsResponse : activeAlertsResponse,
      delays: authoritative ? mapAuthoritativeDelaysResponse : delaysResponse,
      reducedSpeedZones: authoritative ? mapAuthoritativeReducedSpeedZonesResponse : reducedSpeedZonesResponse,
      plannedClosures: authoritative ? mapAuthoritativePlannedClosuresResponse : plannedClosuresResponse,
      performance: null,
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/dashboard" && url.searchParams.get("network") === "regional") {
    if (!isRegionalLiveMode()) {
      sendJson(request, response, 503, { error: "Regional smoke source unavailable" });
      return;
    }
    const regional = regionalDashboardDataForScenario("all-impact-types");
    sendJson(request, response, 200, {
      networkId: "regional",
      availability: "available",
      sourceSystems: ["Metrolinx Open API"],
      message: "Fresh Metrolinx rail alerts loaded.",
      map: {
        stations: regional.stations,
        segments: regional.networkSegments,
        stationNodeImpacts: regional.stationNodeImpacts,
      },
      status: {
        generatedAt: {
          time: "12:00 PM",
          date: "Thursday, June 4, 2026",
          live: true,
          lastPoll: "Metrolinx smoke poll",
        },
        lines: regional.lineStatuses,
      },
      activeAlerts: regional.activeAlerts,
      delays: regional.delays,
      reducedSpeedZones: regional.reducedSpeedZones,
      plannedClosures: regional.plannedClosures,
      performance: regional.ttcPerformance,
    });
    return;
  }

  // Account & Auth Stubs
  if (request.method === "GET" && url.pathname === "/api/auth/me") {
    sendJson(request, response, 200, sessionUser
      ? { authenticated: true, user: sessionUser }
      : { authenticated: false, user: null }
    );
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/auth/demo") {
    sessionUser = demoUser;
    sendJson(request, response, 200, { authenticated: true, user: demoUser }, {
      "set-cookie": "linewatch_session=smoke-demo-session; Path=/; HttpOnly; SameSite=Lax",
    });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/auth/logout") {
    sessionUser = null;
    sendJson(request, response, 200, { authenticated: false, user: null }, {
      "set-cookie": "linewatch_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax",
    });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/auth/register") {
    sendJson(request, response, 200, {
      accepted: true,
      message: "Check your email to verify your LineWatchTO account before signing in.",
      devVerificationToken: "smoke-verification-token",
      expiresAt: "2026-06-06T14:30:00Z",
    });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/auth/email-verification/request") {
    sendJson(request, response, 200, {
      accepted: true,
      message: "If an unverified account exists for that email, a verification link has been sent.",
      devVerificationToken: "smoke-verification-token",
      expiresAt: "2026-06-06T14:30:00Z",
    });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/auth/email-verification/confirm") {
    const body = await readJson(request);
    if (body.token !== "smoke-verification-token") {
      sendJson(request, response, 400, {
        error: "invalid_verification_token",
        message: "Verification link expired or invalid. Request a new link and try again.",
      });
      return;
    }
    sessionUser = verifiedEmailUser;
    sendJson(request, response, 200, {
      authenticated: true,
      user: verifiedEmailUser,
    }, {
      "set-cookie": "linewatch_session=smoke-verification-session; Path=/; HttpOnly; SameSite=Lax",
    });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/auth/password-reset/request") {
    sendJson(request, response, 200, {
      accepted: true,
      message: "If an account exists for that email, a password reset link has been sent.",
      devResetToken: "smoke-reset-token",
      expiresAt: "2026-06-05T15:00:00Z",
    });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/auth/password-reset/confirm") {
    sessionUser = verifiedEmailUser;
    sendJson(request, response, 200, {
      authenticated: true,
      user: verifiedEmailUser,
    }, {
      "set-cookie": "linewatch_session=smoke-reset-session; Path=/; HttpOnly; SameSite=Lax",
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/account/commutes") {
    if (!sessionUser) {
      sendJson(request, response, 401, { error: "not_authenticated", message: "Sign in to use My Commutes." });
      return;
    }
    sendJson(request, response, 200, { commutes: demoCommutes });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/account/stations") {
    if (!sessionUser) {
      sendJson(request, response, 401, { error: "not_authenticated", message: "Sign in to use account features." });
      return;
    }
    sendJson(request, response, 200, { stations: demoSavedStations });
    return;
  }

  if (request.method === "PUT" && /^\/api\/account\/stations\/[^/]+$/.test(url.pathname)) {
    if (!sessionUser) {
      sendJson(request, response, 401, { error: "not_authenticated", message: "Sign in to use account features." });
      return;
    }
    const stationId = decodeURIComponent(url.pathname.split("/").at(-1));
    const networkId = url.searchParams.get("network") === "regional" ? "regional" : "ttc";
    const stationCatalog = networkId === "regional" ? regionalStationSummaries : stationSummariesResponse;
    const station = stationCatalog.stations.find((item) => item.id === stationId);
    if (!station) {
      sendJson(request, response, 404, { error: "unknown_station", message: "Station was not found." });
      return;
    }
    const existing = demoSavedStations.find((item) => item.networkId === networkId && item.station.id === stationId);
    if (existing) {
      sendJson(request, response, 200, existing);
      return;
    }
    const saved = { networkId, station, savedAt: "2026-07-23T14:30:00Z" };
    demoSavedStations = [saved, ...demoSavedStations];
    sendJson(request, response, 201, saved);
    return;
  }

  if (request.method === "DELETE" && /^\/api\/account\/stations\/[^/]+$/.test(url.pathname)) {
    if (!sessionUser) {
      sendJson(request, response, 401, { error: "not_authenticated", message: "Sign in to use account features." });
      return;
    }
    const stationId = decodeURIComponent(url.pathname.split("/").at(-1));
    const networkId = url.searchParams.get("network") === "regional" ? "regional" : "ttc";
    demoSavedStations = demoSavedStations.filter((item) => item.networkId !== networkId || item.station.id !== stationId);
    response.writeHead(204, corsHeaders(request));
    response.end();
    return;
  }

  if (request.method === "PATCH" && /^\/api\/account\/commutes\/[^/]+\/notification-rule$/.test(url.pathname)) {
    if (!sessionUser) {
      sendJson(request, response, 401, { error: "not_authenticated", message: "Sign in to use My Commutes." });
      return;
    }
    const body = await readJson(request);
    const commuteId = url.pathname.split("/")[4];
    const commute = demoCommutes.find((item) => item.id === commuteId);
    if (!commute) {
      sendJson(request, response, 404, { error: "not_found", message: "Commute not found." });
      return;
    }
    commute.notificationRule = {
      ...defaultSavedCommuteNotificationRule,
      ...body,
      eventTypes: {
        ...defaultSavedCommuteNotificationRule.eventTypes,
        ...(body.eventTypes ?? {}),
      },
    };
    commute.updatedAt = "2026-06-05T14:45:00Z";
    sendJson(request, response, 200, commute);
    return;
  }

  // Push Notification Stubs
  if (url.pathname.startsWith("/api/account/push/")) {
    if (!sessionUser) {
      sendJson(request, response, 401, { error: "not_authenticated", message: "Sign in to manage notifications." });
      return;
    }
  }

  if (request.method === "GET" && url.pathname === "/api/account/push/config") {
    sendJson(request, response, 200, {
      webPushAvailable: true,
      vapidPublicKey: "BStubVapidKey",
      preferences: pushPreferences,
      deviceSummary: {
        enabledDeviceCount: 1,
        hasEnabledDevices: true,
      },
    });
    return;
  }

  if (request.method === "PUT" && url.pathname === "/api/account/push/preferences") {
    const body = await readJson(request);
    if (body.commuteNotificationsEnabled !== undefined) pushPreferences.commuteNotificationsEnabled = body.commuteNotificationsEnabled;
    if (body.plannedClosureNotificationsEnabled !== undefined) pushPreferences.plannedClosureNotificationsEnabled = body.plannedClosureNotificationsEnabled;
    if (body.savedCommutes) {
      if (body.savedCommutes.currentDisruptions !== undefined) pushPreferences.savedCommutes.currentDisruptions = body.savedCommutes.currentDisruptions;
      if (body.savedCommutes.plannedClosureReminders !== undefined) pushPreferences.savedCommutes.plannedClosureReminders = body.savedCommutes.plannedClosureReminders;
      if (body.savedCommutes.eventTypes) {
        pushPreferences.savedCommutes.eventTypes = {
          ...pushPreferences.savedCommutes.eventTypes,
          ...body.savedCommutes.eventTypes,
        };
      }
    }
    if (body.lineSubscriptions) {
      if (body.lineSubscriptions.lines) {
        for (const lineSelect of body.lineSubscriptions.lines) {
          const l = pushPreferences.lineSubscriptions.lines.find(x => x.lineId === lineSelect.lineId);
          if (l && lineSelect.subscribed !== undefined) {
            l.subscribed = lineSelect.subscribed;
          }
        }
      }
      if (body.lineSubscriptions.eventTypes) {
        pushPreferences.lineSubscriptions.eventTypes = {
          ...pushPreferences.lineSubscriptions.eventTypes,
          ...body.lineSubscriptions.eventTypes,
        };
      }
    }
    if (body.plannedClosureFollowUp) {
      pushPreferences.plannedClosureFollowUp = body.plannedClosureFollowUp;
    }

    sendJson(request, response, 200, pushPreferences);
    return;
  }

  if (request.method === "PUT" && url.pathname === "/api/account/push/subscription") {
    sendJson(request, response, 200, {
      id: "smoke_stub_sub_1",
      enabled: true,
      commuteNotificationsEnabled: pushPreferences.commuteNotificationsEnabled,
      plannedClosureNotificationsEnabled: pushPreferences.plannedClosureNotificationsEnabled,
    });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/account/push/subscription/disable") {
    response.writeHead(204, corsHeaders(request));
    response.end();
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/account/push/latest") {
    sendJson(request, response, 200, { notification: null });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/account/push/active") {
    sendJson(request, response, 200, { activeTags: [], retainedTags: [] });
    return;
  }

  // Public Dashboard APIs
  if (request.method === "GET" && url.pathname === "/api/alert-history") {
    // Plan 18: rail (or no mode) is the rail alerts; surface the notices; all both.
    const historyMode = url.searchParams.get("mode") ?? "alerts";
    const regionalHistory = url.searchParams.get("network") === "regional";
    const railIncidents = historyMode === "surface" ? [] : [
      ...stubRailHistoryIncidents(),
      ...(regionalHistory && historyMode !== "alerts" ? stubRegionalTrainNoticeIncidents() : []),
    ];
    const noticeIncidents = historyMode === "surface" || historyMode === "all"
      ? regionalHistory ? stubGoBusNoticeIncidents() : stubTtcSurfaceNoticeIncidents()
      : [];
    sendJson(request, response, 200, {
      generatedAt: "2026-08-25T12:30:00-04:00",
      period: url.searchParams.get("period") ?? "today",
      since: "2026-08-25T00:00:00-04:00",
      until: "2026-08-25T12:30:00-04:00",
      mode: historyMode,
      noticeHistoryStartedAt: "2026-08-01T00:00:00-04:00",
      incidents: [...railIncidents, ...noticeIncidents]
        .sort((a, b) => Date.parse(b.latestEventAt) - Date.parse(a.latestEventAt)),
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/diagnostics/capabilities") {
    sendJson(request, response, 200, { rawAlertsEnabled: mode !== "diagnostics-disabled" }, { "cache-control": "no-store" });
    return;
  }

  if (request.method === "GET" && url.pathname.startsWith("/api/diagnostics/raw-alerts/")) {
    const records = url.pathname.endsWith("/regional") ? regionalRawAlertsResponse : rawAlertsResponse;
    const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit") ?? "50")));
    const offset = Math.max(0, Number(url.searchParams.get("offset") ?? "0"));
    sendJson(request, response, 200, {
      items: records.slice(offset, offset + limit),
      limit,
      offset,
      hasMore: offset + limit < records.length,
    }, { "cache-control": "no-store" });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/health/ingestion") {
    sendJson(request, response, 200, {
      status: "success",
      dashboardLive: true,
      startedAt: "2026-06-02T18:11:58Z",
      completedAt: "2026-06-02T18:12:00Z",
      recordsFetched: 44,
      recordsStaged: 44,
      recordsNormalized: 12,
      recordsUnmatched: 32,
      sourceFeedUpdatedAt: "2026-06-02T18:11:30Z",
      sourceEndpoint: "https://alerts.ttc.ca/api/alerts/live-alerts",
      feedAvailability: {
        periodDays: 30,
        availabilityPercentage: 99.72,
        monitoringCoveragePercentage: 98.6,
        successfulChecks: 21385,
        failedChecks: 59,
        totalChecks: 21444,
        monitoringStartedOn: "2026-05-04",
        buckets: Array.from({ length: 30 }, (_, index) => ({
          date: `2026-${index < 28 ? "05" : "06"}-${String(index < 28 ? index + 4 : index - 27).padStart(2, "0")}`,
          status: index === 26 ? "degraded" : "up",
          successfulChecks: index === 26 ? 701 : 718,
          failedChecks: index === 26 ? 17 : 0,
          totalChecks: 718,
        })),
      },
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/health/regional-ingestion") {
    sendJson(request, response, 200, {
      source: "Metrolinx Open API",
      enabled: true,
      configured: true,
      fresh: true,
      status: "success",
      startedAt: "2026-07-29T15:59:58Z",
      completedAt: "2026-07-29T16:00:00Z",
      sourceUpdatedAt: "2026-07-29T15:59:30Z",
      recordsFetched: 31,
      recordsNormalized: 2,
      sourceEndpoints: [
        "https://api.openmetrolinx.com/OpenDataAPI/api/V1/ServiceUpdate/ServiceAlert/All",
        "https://api.openmetrolinx.com/OpenDataAPI/api/V1/UP/Gtfs/Feed/Alerts",
      ],
      feedAvailability: {
        periodDays: 30,
        availabilityPercentage: 99.91,
        monitoringCoveragePercentage: 97.8,
        successfulChecks: 42270,
        failedChecks: 38,
        totalChecks: 42308,
        monitoringStartedOn: "2026-07-01",
        buckets: Array.from({ length: 30 }, (_, index) => ({
          date: `2026-${index < 28 ? "07" : "08"}-${String(index < 28 ? index + 1 : index - 27).padStart(2, "0")}`,
          status: index === 24 ? "degraded" : "up",
          successfulChecks: index === 24 ? 1410 : 1440,
          failedChecks: index === 24 ? 30 : 0,
          totalChecks: 1440,
        })),
      },
      collections: [
        { sourceSystem: "go-service-alerts", label: "GO service alerts", kind: "rider-alert", required: true, status: "complete", recordsFetched: 6, sourceUpdatedAt: "2026-07-29T15:59:30Z" },
        { sourceSystem: "up-gtfs-alerts", label: "UP rail service alerts", kind: "rider-alert", required: true, status: "complete", recordsFetched: 1, sourceUpdatedAt: "2026-07-29T15:59:25Z" },
      ],
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/health/regional-schedule") {
    sendJson(request, response, 200, {
      status: "healthy",
      scheduleActive: true,
      lookaheadCovered: true,
      requiredThrough: "2026-08-05",
      mappedStationLines: 90,
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/trains") {
    if (estimatedTrainConnectionDropped) {
      sendJson(request, response, 503, { error: "Train marker source temporarily unavailable" });
      return;
    }
    const advancedTimestamp = "2026-06-04T16:00:01Z";
    sendJson(request, response, 200, estimatedTrainMotionAdvanced ? {
      ...estimatedTrainsResponse,
      feedCreatedAt: "2026-06-04T15:59:51Z",
      generatedAt: advancedTimestamp,
      markers: estimatedTrainsResponse.markers.map((marker) => ({
        ...marker,
        progress: 0.5,
        feedCreatedAt: "2026-06-04T15:59:51Z",
        updatedAt: advancedTimestamp,
      })),
    } : estimatedTrainsResponse);
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/accessibility-outages") {
    const regional = url.searchParams.get("network") === "regional";
    const hasRegionalOutage = regional && isRegionalLiveMode();
    sendJson(request, response, 200, {
      generatedAt: "2026-07-28T19:48:00Z",
      fresh: hasRegionalOutage,
      source: regional ? "Metrolinx Open API" : "TTC Live Alerts",
      assetTypes: hasRegionalOutage ? [{
        assetType: "elevator",
        label: "Elevator outages",
        count: 1,
        lines: [{
          lineId: "regional-le",
          lineNumber: "LE",
          lineName: "Lakeshore East",
          color: "#ee2722",
          count: 1,
        }],
      }, {
        assetType: "escalator",
        label: "Escalator outages",
        count: 0,
        lines: [],
      }] : [],
      groups: hasRegionalOutage ? [{
        lineId: "regional-le",
        lineNumber: "LE",
        lineName: "Lakeshore East",
        color: "#ee2722",
        stations: [{
          stationId: "eglinton",
          stationName: "Eglinton",
          count: 1,
          outages: [{
            id: "regional-accessibility-smoke",
            assetType: "elevator",
            title: "Elevator out of service",
            description: "The east tunnel elevator is out of service.",
            cause: "Elevator-Escalator Disruption",
            updatedAt: "2026-07-28T18:50:33Z",
            source: "Metrolinx Open API",
          }],
        }],
      }] : [],
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/surface-notices") {
    const regional = url.searchParams.get("network") === "regional";
    const fresh = regional ? isRegionalLiveMode() : mode !== "unavailable";
    const notices = fresh && regional ? [{
      id: "regional-notice-smoke",
      category: "service-change",
      routeType: "GO / UP",
      routeIds: ["BR"],
      title: "Barrie station construction notice",
      description: "Use the temporary station entrance during construction.",
      location: "Aurora GO",
      stopIds: ["AU"],
      stops: [{ stopId: "AU", stopName: "Aurora GO" }],
      direction: null,
      cause: "Station General Information",
      startAt: null,
      endAt: null,
      updatedAt: "2026-07-30T13:55:00Z",
      url: null,
      source: "Metrolinx GO information, marketing + GTFS-RT bus alerts",
    }, {
      id: "regional-go-bus-notice-smoke",
      category: "detour",
      routeType: "GO Bus",
      routeIds: ["31"],
      title: "Route 31 buses are detouring",
      description: "Use temporary stops.",
      location: "",
      stopIds: [],
      stops: [],
      direction: null,
      cause: "Construction",
      startAt: null,
      endAt: null,
      updatedAt: "2026-07-30T13:56:00Z",
      url: null,
      source: "Metrolinx GO information, marketing + GTFS-RT bus alerts",
    }] : [];
    sendJson(request, response, 200, {
      generatedAt: "2026-07-30T14:00:00Z",
      fresh,
      source: regional ? "Metrolinx GO information, marketing + GTFS-RT bus alerts" : "TTC Live Alerts + GTFS-RT",
      categories: [
        { category: "service-change", label: "Service changes", count: notices.filter((notice) => notice.category === "service-change").length },
        { category: "bypass", label: "Bypasses", count: 0 },
        { category: "detour", label: "Detours", count: notices.filter((notice) => notice.category === "detour").length },
        { category: "no-service", label: "No service", count: 0 },
        { category: "notice", label: "Notices", count: 0 },
      ],
      notices: url.searchParams.get("limit") === "0" ? [] : notices,
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/regional/trip-changes") {
    const fresh = isRegionalLiveMode();
    const stationId = url.searchParams.get("stationId");
    const query = (url.searchParams.get("query") ?? "").toLowerCase();
    const change = {
      id: "regional-trip-change-2026-06-04-BR681-cancellation",
      kind: "cancellation",
      tripId: "BR681",
      tripNumber: "681",
      lineId: "regional-br",
      lineNumber: "BR",
      lineName: "Barrie",
      destination: "Allandale Waterfront GO",
      serviceDate: "2026-06-04",
      scheduledStartAt: "2026-06-04T16:03:00Z",
      updatedAt: "2026-06-04T15:58:00Z",
      scheduleMatched: true,
      title: "Train cancelled",
      description: "Train 681 has been cancelled.",
      cause: "Operational issue",
      sourceSystems: ["metrolinx-go-train-exceptions", "metrolinx-go-gtfs-trip-updates"],
      affectedStops: [{
        stationId: "union",
        stationName: "Union Station",
        kind: "cancellation",
        scheduledAt: "2026-06-04T16:03:00Z",
        platform: "4",
      }],
    };
    const matchesStation = !stationId || change.affectedStops.some((stop) => stop.stationId === stationId);
    const matchesQuery = !query || [
      change.tripNumber,
      change.lineName,
      change.destination,
      ...change.affectedStops.map((stop) => stop.stationName),
    ].join(" ").toLowerCase().includes(query);
    sendJson(request, response, 200, {
      generatedAt: "2026-06-04T16:00:00Z",
      fresh,
      source: "Metrolinx GO trip-change feeds",
      sourceUpdatedAt: fresh ? "2026-06-04T15:58:00Z" : null,
      totalCount: fresh && matchesStation && matchesQuery ? 1 : 0,
      changes: fresh && matchesStation && matchesQuery ? [change] : [],
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/regional/trains") {
    if (mode === "regional-timed-trains") {
      // One moving KI train, timed from its predicted arrival at Weston 30 s
      // after the first request, on a 60 s link: clients advance it by the clock.
      const now = Date.now();
      const iso = (time) => new Date(time).toISOString().replace(/\.\d{3}Z$/, "Z");
      const [marker] = regionalEstimatedTrainsResponse.markers;
      sendJson(request, response, 200, {
        ...regionalEstimatedTrainsResponse,
        feedCreatedAt: iso(now - 2_000),
        generatedAt: iso(now),
        markers: [{
          ...marker,
          progress: 0.5,
          segmentTravelSeconds: 60,
          predictedAt: iso(timedTrainArrivesAt ??= now + 30_000),
          moving: true,
          timed: true,
          feedCreatedAt: iso(now - 2_000),
          updatedAt: iso(now - 2_000),
        }],
      });
      return;
    }
    sendJson(request, response, 200, regionalEstimatedTrainsResponse);
    return;
  }

  const regionalArrivalMatch = url.pathname.match(/^\/api\/regional\/stations\/([^/]+)\/arrivals$/);
  if (request.method === "GET" && regionalArrivalMatch) {
    const stationId = decodeURIComponent(regionalArrivalMatch[1]);
    if (!isRegionalLiveMode()) {
      sendJson(request, response, 200, {
        stationId,
        stationName: stationId,
        availability: "disabled",
        generatedAt: "2026-07-28T19:48:00Z",
        sourceUpdatedAt: null,
        source: "Metrolinx",
        message: "Regional station arrivals are disabled.",
        arrivals: [],
      });
      return;
    }
    sendJson(request, response, 200, {
      stationId,
      stationName: "Union",
      availability: "available",
      generatedAt: "2026-06-04T16:00:00Z",
      sourceUpdatedAt: "2026-06-04T15:59:43Z",
      source: "Metrolinx GO Next Service",
      message: "Fresh Metrolinx regional train estimates.",
      arrivals: [{
        lineId: "regional-ki",
        lineNumber: "KI",
        lineName: "Kitchener",
        direction: "Kitchener GO",
        minutes: 7,
        predictedAt: "2026-06-04T16:07:00Z",
        scheduledAt: "2026-06-04T16:01:00Z",
        delayMinutes: 6,
        platform: "11",
        tripNumber: "3775",
        coachCount: 12,
        source: "Metrolinx GO Next Service",
        status: "live",
      }],
    });
    return;
  }

  // Live streetcar (plan 13, S4) and bus (S8) positions: off unless a spec routes its own answer.
  if (request.method === "GET"
    && (url.pathname === "/api/surface/streetcars/positions" || url.pathname === "/api/surface/buses/positions")) {
    sendJson(request, response, 200, {
      networkId: "ttc",
      state: "disabled",
      source: "TTC GTFS-RT vehicle positions",
      generatedAt: "2026-08-14T16:00:00Z",
      sourceUpdatedAt: null,
      maxSourceAgeSeconds: 120,
      vehicleStaleAfterSeconds: 120,
      vehicleMaxAgeSeconds: 300,
      refreshSeconds: 15,
      vehicles: [],
    });
    return;
  }

  // Live GO bus positions (plan 13, S9): off unless a spec routes its own answer.
  if (request.method === "GET" && url.pathname === "/api/regional/buses/positions") {
    sendJson(request, response, 200, {
      networkId: "regional",
      state: "disabled",
      source: "Metrolinx GO GTFS-RT VehiclePosition",
      generatedAt: "2026-08-14T16:00:00Z",
      sourceUpdatedAt: null,
      maxSourceAgeSeconds: 120,
      vehicleStaleAfterSeconds: 300,
      vehicleMaxAgeSeconds: 900,
      refreshSeconds: 15,
      vehicles: [],
    });
    return;
  }

  // One TTC surface stop (plan 13, S3). Times sit just after the smoke tests' frozen 2026-08-14T16:00Z clock.
  const surfaceStopMatch = url.pathname.match(/^\/api\/surface\/stops\/([^/]+)\/arrivals$/);
  if (request.method === "GET" && surfaceStopMatch) {
    const stopCode = decodeURIComponent(surfaceStopMatch[1]);
    // 14999 is a bay at Stub Station (plan 13, S7 review): its panel links back to the station.
    // 2034 is a bus-only pole on the 29 Dufferin (plan 14, U5: route panel to departures).
    if (stopCode !== "100" && stopCode !== "14999" && stopCode !== "2034") {
      sendJson(request, response, 404, { error: "Unknown stop" });
      return;
    }
    const atStation = stopCode === "14999";
    const busStop = stopCode === "2034";
    sendJson(request, response, 200, {
      networkId: "ttc",
      stopCode,
      stopId: stopCode,
      stopName: atStation ? "Stub Station at Bay 7" : busStop ? "Dufferin St at College St" : "Bathurst St at Fort York Blvd",
      stationId: atStation ? "stub-station" : null,
      latitude: busStop ? 43.65266 : 43.638947,
      longitude: busStop ? -79.43266 : -79.400771,
      availability: "available",
      message: null,
      generatedAt: "2026-08-14T16:00:00Z",
      horizonMinutes: 120,
      live: { state: "live", sourceUpdatedAt: "2026-08-14T15:59:50Z", maxAgeSeconds: 120, source: "TTC GTFS-RT bus and streetcar trip updates" },
      schedule: { state: "available", serviceStart: "2026-08-02", serviceEnd: "2026-09-05", source: "TTC published GTFS schedule" },
      routes: [busStop ? {
        route: "29",
        routeName: "Dufferin",
        mode: "bus",
        destination: "South - 29 Dufferin towards Exhibition",
        departures: [
          { status: "live", at: "2026-08-14T16:03:00Z", predictedAt: "2026-08-14T16:03:00Z", scheduledAt: "2026-08-14T16:02:00Z", minutes: 3 },
          { status: "scheduled", at: "2026-08-14T16:12:00Z", predictedAt: null, scheduledAt: "2026-08-14T16:12:00Z", minutes: 12 },
        ],
      } : {
        route: "511",
        routeName: "Bathurst",
        mode: "streetcar",
        destination: "North - 511 Bathurst towards Bathurst Station",
        departures: [
          { status: "live", at: "2026-08-14T16:04:00Z", predictedAt: "2026-08-14T16:04:00Z", scheduledAt: "2026-08-14T16:03:00Z", minutes: 4 },
          { status: "scheduled", at: "2026-08-14T16:20:00Z", predictedAt: null, scheduledAt: "2026-08-14T16:20:00Z", minutes: 20 },
        ],
      }],
    });
    return;
  }

  // One GO bus stop (plan 13, S6): a live time Metrolinx moved off the schedule, and a scheduled one.
  const goBusStopMatch = url.pathname.match(/^\/api\/regional\/bus-stops\/([^/]+)\/departures$/);
  if (request.method === "GET" && goBusStopMatch) {
    const stopCode = decodeURIComponent(goBusStopMatch[1]);
    if (stopCode !== "00008") {
      sendJson(request, response, 404, { error: "Unknown stop" });
      return;
    }
    sendJson(request, response, 200, {
      networkId: "regional",
      stopCode,
      stopName: "Yonge St. @ Sheppard Ave.",
      routes: ["19", "27", "67", "96"],
      availability: "available",
      message: null,
      generatedAt: "2026-08-14T16:00:00Z",
      sourceUpdatedAt: "2026-08-14T15:59:50Z",
      source: "Metrolinx GO Next Service",
      horizonMinutes: 120,
      departures: [
        { route: "19", routeName: "Mississauga / North York", destination: "19 - Square One", minutes: 7, at: "2026-08-14T16:06:30Z", predictedAt: "2026-08-14T16:06:30Z", scheduledAt: "2026-08-14T16:05:00Z", bayPlatform: "", tripId: "19101", status: "live" },
        { route: "96", routeName: "Oshawa / Finch Express", destination: "96 - Oshawa", minutes: 25, at: "2026-08-14T16:25:00Z", predictedAt: null, scheduledAt: "2026-08-14T16:25:00Z", bayPlatform: "", tripId: "96101", status: "scheduled" },
      ],
    });
    return;
  }

  const surfaceConnectionMatch = url.pathname.match(/^\/api\/(regional\/)?stations\/([^/]+)\/surface-connections$/);
  if (request.method === "GET" && surfaceConnectionMatch) {
    const regional = Boolean(surfaceConnectionMatch[1]);
    const stationId = decodeURIComponent(surfaceConnectionMatch[2]);
    sendJson(request, response, 200, {
      networkId: regional ? "regional" : "ttc",
      stationId,
      stationName: regional ? "Weston" : "Stub Station",
      availability: "available",
      generatedAt: "2026-08-14T13:00:00Z",
      sourceUpdatedAt: "2026-08-14T12:59:50Z",
      source: regional ? "Metrolinx GO Next Service" : "TTC GTFS-RT bus and streetcar trip updates",
      message: "Fresh station surface connections.",
      arrivals: [{
        agency: regional ? "GO Transit" : "TTC",
        mode: regional ? "bus" : "streetcar",
        route: regional ? "31" : "504",
        routeName: regional ? "Georgetown" : "King",
        destination: regional ? "Guelph" : "Dundas West Station",
        minutes: 5,
        predictedAt: "2026-08-14T13:05:00Z",
        scheduledAt: "2026-08-14T13:04:00Z",
        bayPlatform: regional ? "" : "Bay 7",
        stopName: regional ? "Weston GO" : "Stub Station at Bay 7",
        tripId: regional ? "go-bus-31" : "ttc-504",
        source: regional ? "Metrolinx GO Next Service" : "TTC GTFS-RT bus and streetcar trip updates",
        status: "live",
      }],
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/stations") {
    sendJson(request, response, 200, stationSummariesResponse);
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/stations/stub-station") {
    sendJson(request, response, 200, stationDetailResponse);
    return;
  }

  sendJson(request, response, 404, { error: "Unknown smoke API route" });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`LineWatch smoke API stub listening on http://127.0.0.1:${port}`);
});

// Alert History (plan 18). Rail alerts, as every mode but surface lists them.
function stubRailHistoryIncidents() {
  return [
    {
      incidentId: "ttc-route-history-1:occurrence:101",
      alertId: "ttc-route-history-1",
      sourceId: "history-1",
      lineId: "line-2",
      lineNumber: "2",
      lineName: "Bloor-Danforth",
      eventType: "delay",
      title: "Track issue at Warden",
      location: "Victoria Park to Warden",
      displayDirection: "Eastbound",
      source: "TTC Live Alerts",
      cause: "Track Issue",
      status: "cleared",
      latestState: "cleared",
      latestEventAt: "2026-08-25T10:27:00-04:00",
      firstSeenAt: "2026-08-24T11:52:00-04:00",
      lastUpdatedAt: "2026-08-25T09:15:00-04:00",
      clearedAt: "2026-08-25T10:27:00-04:00",
      durationMinutes: 1355,
      events: [
        { id: 103, state: "cleared", label: "Service restored", happenedAt: "2026-08-25T10:27:00-04:00", title: "Track issue at Warden", description: "Service restored.", location: "Victoria Park to Warden", displayDirection: "Eastbound", cause: "Track Issue", source: "TTC Live Alerts" },
        { id: 102, state: "updated", label: "Alert updated", happenedAt: "2026-08-25T09:15:00-04:00", title: "Track issue at Warden", description: "Crews continue track repairs.", location: "Victoria Park to Warden", displayDirection: "Eastbound", cause: "Track Issue", source: "TTC Live Alerts" },
        { id: 101, state: "opened", label: "Alert opened", happenedAt: "2026-08-24T11:52:00-04:00", title: "Track issue at Warden", description: "Trains are moving slowly.", location: "Victoria Park to Warden", displayDirection: "Eastbound", cause: "Track Issue", source: "TTC Live Alerts" },
      ],
    },
    {
      incidentId: "ttc-route-history-2:occurrence:201",
      alertId: "ttc-route-history-2",
      sourceId: "history-2",
      lineId: "line-1",
      lineNumber: "1",
      lineName: "Yonge-University",
      eventType: "reduced-speed-zone",
      title: "Reduced speed zone near Rosedale",
      location: "Rosedale to Bloor-Yonge",
      displayDirection: "Southbound",
      source: "TTC Live Alerts",
      cause: "Track Issue",
      status: "active",
      latestState: "updated",
      latestEventAt: "2026-08-25T10:23:00-04:00",
      firstSeenAt: "2026-08-25T03:02:00-04:00",
      lastUpdatedAt: "2026-08-25T10:23:00-04:00",
      clearedAt: null,
      durationMinutes: null,
      events: [
        { id: 202, state: "updated", label: "Alert updated", happenedAt: "2026-08-25T10:23:00-04:00", title: "Reduced speed zone near Rosedale", description: "Track work continues.", location: "Rosedale to Bloor-Yonge", displayDirection: "Southbound", cause: "Track Issue", source: "TTC Live Alerts" },
        { id: 201, state: "opened", label: "Alert opened", happenedAt: "2026-08-25T03:02:00-04:00", title: "Reduced speed zone near Rosedale", description: "Trains are moving slowly.", location: "Rosedale to Bloor-Yonge", displayDirection: "Southbound", cause: "Track Issue", source: "TTC Live Alerts" },
      ],
    },
  ];
}

function stubNoticeIncident({ network, occurrence, alertId, mode = "surface", routeType, routeIds, stops = [], category = "detour", title, status, at, firstSeenAt }) {
  const cleared = status === "cleared";
  const source = network === "regional" ? "Metrolinx GO information, marketing + GTFS-RT bus alerts" : "TTC Live Alerts + GTFS-RT";
  const event = (id, state, label, happenedAt) => ({
    id, state, label, happenedAt, title, description: "", location: stops.map((stop) => stop.stopName).join(", "),
    displayDirection: null, cause: null, source,
  });
  const events = cleared
    ? [event(occurrence * 10 + 2, "cleared", "No Longer Listed", at), event(occurrence * 10 + 1, "opened", "Notice Posted", firstSeenAt)]
    : [event(occurrence * 10 + 1, "opened", "Notice Posted", at)];
  return {
    incidentId: `notice:${network}:${occurrence}`,
    alertId,
    sourceId: alertId,
    lineId: null,
    lineNumber: null,
    lineName: null,
    eventType: category === "notice" ? "notice" : `notice-${category}`,
    title,
    location: stops.map((stop) => stop.stopName).join(", "),
    displayDirection: null,
    source,
    cause: null,
    status: cleared ? "cleared" : "active",
    latestState: cleared ? "cleared" : "opened",
    latestEventAt: at,
    firstSeenAt: cleared ? firstSeenAt : at,
    lastUpdatedAt: cleared ? firstSeenAt : at,
    clearedAt: cleared ? at : null,
    durationMinutes: cleared ? Math.round((Date.parse(at) - Date.parse(firstSeenAt)) / 60_000) : null,
    events,
    stationIds: [],
    mode,
    kind: "notice",
    routeIds,
    stops,
    routeType,
    category,
    timing: network === "regional" ? null : "live",
    url: null,
    beforeHistory: false,
  };
}

/**
 * TTC: a notice still listed (its Service Notices card is `history-live-29`),
 * a past one naming two Keele St poles, and enough older past notices on
 * unscheduled routes that the past one is on the second page.
 */
function stubTtcSurfaceNoticeIncidents() {
  const filler = Array.from({ length: 55 }, (_, index) => stubNoticeIncident({
    network: "ttc",
    occurrence: 1000 + index,
    alertId: `history-filler-${index}`,
    routeType: "Bus",
    routeIds: [String(900 + index)],
    title: `Past filler notice ${index}`,
    status: "cleared",
    at: new Date(Date.parse("2026-08-25T08:00:00-04:00") - index * 60_000).toISOString(),
    firstSeenAt: "2026-08-24T08:00:00-04:00",
  }));
  return [
    stubNoticeIncident({
      network: "ttc",
      occurrence: 1,
      alertId: "history-live-29",
      routeType: "Bus",
      routeIds: ["29"],
      stops: [{ stopId: "2034", stopName: "Dufferin St at College St" }],
      category: "no-service",
      title: "29 Dufferin: Buses not stopping at College",
      status: "active",
      at: "2026-08-25T11:40:00-04:00",
    }),
    ...filler,
    stubNoticeIncident({
      network: "ttc",
      occurrence: 2,
      alertId: "history-past-41",
      routeType: "Bus",
      routeIds: ["41"],
      stops: [
        { stopId: "7897", stopName: "Keele St at Sheppard Ave West North Side" },
        { stopId: "11321", stopName: "Keele St at Finch Ave West - Finch West Station" },
      ],
      title: "41 Keele: Detour via Sheppard",
      status: "cleared",
      at: "2026-08-25T06:00:00-04:00",
      firstSeenAt: "2026-08-24T22:10:00-04:00",
    }),
  ];
}

/** GO/UP train notices are rail-mode notices: nothing on the Map View to frame. */
function stubRegionalTrainNoticeIncidents() {
  return [stubNoticeIncident({
    network: "regional",
    occurrence: 3,
    alertId: "history-past-barrie-notice",
    mode: "rail",
    routeType: "GO / UP",
    routeIds: ["BR"],
    stops: [{ stopId: "AU", stopName: "Aurora GO" }],
    category: "service-change",
    title: "Barrie station construction notice",
    status: "cleared",
    at: "2026-08-25T09:00:00-04:00",
    firstSeenAt: "2026-08-24T09:00:00-04:00",
  }), {
    // Recorded with the rail alerts, listed among the notices: no alert kind fits it.
    ...stubRailHistoryIncidents()[0],
    incidentId: "regional-go-history-advisory:occurrence:301",
    alertId: "regional-go-history-advisory",
    sourceId: "M0000000301",
    lineId: "regional-le",
    lineNumber: "LE",
    lineName: "Lakeshore East",
    eventType: "advisory",
    title: "Ride into the new year with free service",
    location: "",
    displayDirection: null,
    source: "Metrolinx Open API",
    cause: null,
    latestEventAt: "2026-08-25T08:00:00-04:00",
    lastUpdatedAt: null,
    clearedAt: "2026-08-25T08:00:00-04:00",
    durationMinutes: 1200,
    events: [
      { id: -301, state: "cleared", label: "No Longer Listed", happenedAt: "2026-08-25T08:00:00-04:00", title: "Ride into the new year with free service", description: "Scope and effect uncertain. Special late-night trains.", location: "", displayDirection: null, cause: null, source: "Metrolinx Open API" },
      { id: 301, state: "opened", label: "Alert opened", happenedAt: "2026-08-24T12:00:00-04:00", title: "Ride into the new year with free service", description: "Scope and effect uncertain. Special late-night trains.", location: "", displayDirection: null, cause: null, source: "Metrolinx Open API" },
    ],
  }];
}

function stubGoBusNoticeIncidents() {
  return [stubNoticeIncident({
    network: "regional",
    occurrence: 4,
    alertId: "history-past-go-bus-31",
    routeType: "GO Bus",
    routeIds: ["31"],
    title: "Route 31 buses detoured",
    status: "cleared",
    at: "2026-08-25T07:30:00-04:00",
    firstSeenAt: "2026-08-24T07:30:00-04:00",
  })];
}
