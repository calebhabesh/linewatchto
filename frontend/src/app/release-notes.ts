import { lineWatchAppVersion } from "./app-build.ts";

export type ReleaseNoteSection = {
  title: string;
  items: string[];
};

export type ReleaseNote = {
  version: string;
  releasedAt: string;
  title: string;
  summary: string;
  announceOnLaunch: boolean;
  sections: ReleaseNoteSection[];
};

export type ReleaseNotePreview = Pick<ReleaseNote, "version" | "title" | "summary" | "sections">;

export const RELEASE_NOTES_SEEN_STORAGE_KEY = "linewatch-seen-release-notes-version";

export const releaseNotes: ReleaseNote[] = [
  {
    version: "1.6.0",
    releasedAt: "2026-12-01",
    title: "Streetcar, bus and GO Bus notices in Alert History",
    summary: "Alert History now keeps 30 days of streetcar, bus, GO Bus and GO/UP service notices beside train alerts, and remembers which ones you want to see.",
    announceOnLaunch: true,
    sections: [
      {
        title: "Highlights",
        items: [
          "Choose All, trains, or streetcars and buses (GO Bus on GO/UP) at the top of Alert History. Each network remembers your choice on this device, and it opens on trains until you pick.",
          "Notices are kept for 30 days from this update. Ones already posted when it arrived show as listed before history began, without a start time.",
          "A notice that is no longer listed says so. That doesn't mean service is back to normal, so it never reads as restored.",
          "View on a notice that is still listed opens its Service Notices card. On an older one, it shows the notice's stops or routes on the Map View under a Viewing Past Notice banner.",
        ],
      },
      {
        title: "Also in this release",
        items: [
          "My Stations shows each saved station as a compact board, with one row per direction and arrival tiles that keep their places.",
          "In My Commutes, each direction's status now counts only what reaches its trips: what is in effect now and planned work during its trip times. The card names the next trip it checked.",
          "GO/UP advisories in Alert History no longer read as Service Restored, and show when they were first seen.",
        ],
      },
    ],
  },
  {
    version: "1.5.0",
    releasedAt: "2026-11-30",
    title: "Commutes across GO/UP and the TTC",
    summary: "One saved commute can now start on GO or UP and finish on the TTC, or the other way round, and its travel time follows the trains scheduled when you ride.",
    announceOnLaunch: false,
    sections: [
      {
        title: "Highlights",
        items: [
          "Choose a GO or UP station at one end and a TTC station at the other, and My Commutes saves one route that changes networks at a transfer point such as Union, Kipling, or Kennedy. Change At picks where you switch, and each part is checked only against its own network's alerts.",
          "Every station picker now lists both networks, and you can browse stations line by line.",
          "Travel times are worked out from the trains scheduled in each leg's trip times and split into riding, waiting, and walking. Walks between GO/UP and TTC stations are LineWatchTO estimates. An optional Via Station sends the TTC part through a station you choose.",
          "Both maps preview every part of a commute, with the walk between networks, and the route banner stays put when you switch between the System Map and Map View.",
        ],
      },
    ],
  },
  {
    version: "1.4.0",
    releasedAt: "2026-11-24",
    title: "Reliability Analytics starts collecting",
    summary: "LineWatchTO has begun recording TTC and GO/UP disruption history. The sample is small for now, and gets more useful as it grows.",
    announceOnLaunch: false,
    sections: [
      {
        title: "Highlights",
        items: [
          "Data collection has only just begun. The 30-day, 90-day, 6-month, year-to-date, and 12-month ranges are ready, but each shows only the days recorded so far until there is enough history to fill it.",
          "The Reliability Analytics panel has its own range picker, key figures, daily trend, time-of-day, station, and alert-type views, with a card for each line in its own colour.",
          "The full TTC and GO/UP Analytics pages add custom dates, line and station filters, comparisons, charts, counted episodes, and CSV exports, with polling and schedule gaps shown.",
          "Disruptions are grouped into Service Stopped, Delays, and Slow Zones, weighted by the share of scheduled stations affected. Time With Any Alert and Service-Stopped Hours stay alongside.",
        ],
      },
    ],
  },
  {
    version: "1.3.0",
    releasedAt: "2026-11-01",
    title: "Clearer maps, steadier alerts",
    summary: "The TTC and GO/UP maps now work the same way, and notifications recover on their own.",
    announceOnLaunch: false,
    sections: [
      {
        title: "Highlights",
        items: [
          "TTC and GO/UP maps show disruptions the same way: the same colours, alert badges, station alerts and commute previews, and GO/UP responds faster to taps and hovers.",
          "Notifications reconnect on their own when a phone replaces its subscription, and catch you up on alerts you missed; Notification Diagnostics shows what reached each device.",
          "GO/UP arrivals in My Stations name each platform, and long destinations wrap instead of being cut off.",
        ],
      },
    ],
  },
  {
    version: "1.1.0",
    releasedAt: "2026-09-19",
    title: "A new way to explore",
    summary: "A new geographic Map view and redesigned desktop sidebar make service easier to explore across TTC and GO/UP.",
    announceOnLaunch: false,
    sections: [
      {
        title: "Highlights",
        items: [
          "Switch between the familiar Diagram and the new geographic Map view.",
          "Use the redesigned desktop sidebar to search, check current service, and open My Stations or My Commutes without leaving the map.",
          "Navigate clearer map controls, disruption overlays, and responsive layouts across desktop and mobile.",
        ],
      },
    ],
  },
  {
    version: "1.0.0",
    releasedAt: "2026-06-24",
    title: "The first LineWatchTO release",
    summary: "A map-first dashboard for checking TTC and GO/UP service and keeping everyday trips close at hand.",
    announceOnLaunch: false,
    sections: [
      {
        title: "Highlights",
        items: [
          "Follow source-linked service alerts, planned closures, accessibility outages, and station arrivals.",
          "Save favourite stops in My Stations and monitor regular trips with My Commutes.",
          "Search across TTC and GO/UP, review reliability, and opt in to commute or line notifications.",
        ],
      },
    ],
  },
];

export const latestReleaseNote = releaseNotes[0] ?? null;
export const hasReleaseNotes = releaseNotes.length > 0;

function releaseNoteForVersion(version: string | null | undefined) {
  const normalizedVersion = version?.trim();
  if (!normalizedVersion) {
    return null;
  }

  return releaseNotes.find((note) => note.version === normalizedVersion) ?? null;
}

export const currentReleaseNote = releaseNoteForVersion(lineWatchAppVersion);

export function releaseNotePreviewForVersion(version: string | null | undefined): ReleaseNotePreview | null {
  const note = releaseNoteForVersion(version);
  if (!note) {
    return null;
  }

  return {
    version: note.version,
    title: note.title,
    summary: note.summary,
    sections: note.sections,
  };
}

export function shouldShowReleaseNotesNotice(note: ReleaseNote | null | undefined, seenVersion: string | null | undefined) {
  if (!note?.announceOnLaunch) {
    return false;
  }

  return seenVersion?.trim() !== note.version;
}
