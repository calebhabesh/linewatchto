"use client";

import { Search, SunMoon, X } from "lucide-react";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  persistVisualPreferencesCookie,
  defaultVisualPreferences,
  readVisualPreferencesFromStorage,
  visualPreferenceStorageKeys,
} from "../visual-preferences";
import { TransitLineBadge } from "../../components/TransitLineBadge";
import styles from "./transit-guide.module.css";

type DirectoryLine = { id: string; number: string; name: string };

type DirectoryStation = {
  id: string;
  name: string;
  href: string;
  wheelchairAccessible: boolean;
  lineIds: string[];
};

type FinderStation = { id: string; name: string; href: string; network: string; lineIds: string[] };

function applyStoredDisplayPreferences() {
  const shell = document.querySelector<HTMLElement>("[data-guide-shell]");
  if (!shell) return defaultVisualPreferences.theme;

  const stored = readVisualPreferencesFromStorage(window.localStorage);
  const theme = stored.theme ?? defaultVisualPreferences.theme;
  shell.classList.toggle("dark", theme === "dark" || stored.highContrast === true);
  shell.classList.toggle("high-contrast", stored.highContrast === true);
  shell.classList.toggle("motion-paused", stored.reducedMotion === true);
  return theme;
}

export function GuideNav() {
  const pathname = usePathname();
  const reliabilityHref = pathname.startsWith("/go-up") ? "/go-up/reliability" : "/ttc/reliability";
  const analyticsHref = pathname.startsWith("/go-up") ? "/go-up/analytics" : "/ttc/analytics";
  const activeKey = pathname.endsWith("/reliability")
    ? "reliability"
    : pathname.endsWith("/analytics")
    ? "analytics"
    : pathname.startsWith("/ttc")
      ? "ttc"
      : pathname.startsWith("/go-up")
        ? "go-up"
        : pathname.startsWith("/explore")
          ? "explore"
          : null;

  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    // The row scrolls sideways on phones; start with the current page's link in it.
    const nav = navRef.current;
    const link = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !link) return;
    const overflow = link.getBoundingClientRect().right - nav.getBoundingClientRect().right;
    if (overflow > 0) nav.scrollLeft += overflow;
  }, [activeKey]);

  function toggleTheme() {
    const currentTheme = readVisualPreferencesFromStorage(window.localStorage).theme ?? defaultVisualPreferences.theme;
    const nextTheme = currentTheme === "dark" ? "light" : "dark";
    window.localStorage.setItem(visualPreferenceStorageKeys.theme, nextTheme);
    const stored = readVisualPreferencesFromStorage(window.localStorage);
    persistVisualPreferencesCookie({
      theme: nextTheme,
      highContrast: stored.highContrast ?? defaultVisualPreferences.highContrast,
      reducedMotion: stored.reducedMotion,
      estimatedTrainsEnabled: stored.estimatedTrainsEnabled ?? defaultVisualPreferences.estimatedTrainsEnabled,
      dotBackgroundEnabled: stored.dotBackgroundEnabled ?? defaultVisualPreferences.dotBackgroundEnabled,
      defaultNetwork: stored.defaultNetwork ?? defaultVisualPreferences.defaultNetwork,
      mapView: stored.mapView ?? defaultVisualPreferences.mapView,
    }, window.location.protocol);
    applyStoredDisplayPreferences();
  }

  const links = [
    { key: "explore", href: "/explore", label: "Explore" },
    { key: "ttc", href: "/ttc", label: "TTC" },
    { key: "go-up", href: "/go-up", label: "GO & UP" },
    { key: "analytics", href: analyticsHref, label: "Analytics" },
    { key: "reliability", href: reliabilityHref, label: "Reliability" },
  ];

  return (
    <div className={styles.navGroup}>
      <nav ref={navRef} className={styles.nav} aria-label="Transit guides">
        {links.map((link) => (
          <a key={link.key} href={link.href} aria-current={activeKey === link.key ? "page" : undefined}>
            {link.label}
          </a>
        ))}
      </nav>
      <button
        type="button"
        className={styles.themeToggle}
        onClick={toggleTheme}
        aria-label="Toggle theme"
        title="Toggle theme"
      >
        <SunMoon size={18} aria-hidden="true" />
      </button>
    </div>
  );
}

function normalizeStationName(value: string) {
  return value.trim().toLocaleLowerCase("en-CA").replace(/[’']/g, "").replace(/[-.\s]+/g, " ");
}

function StationSearchField({
  value,
  onChange,
  controls,
  clearLabel,
  large = false,
}: {
  value: string;
  onChange: (value: string) => void;
  controls: string;
  clearLabel: string;
  large?: boolean;
}) {
  return (
    <label className={large ? `${styles.search} ${styles.searchLarge}` : styles.search}>
      <Search size={18} aria-hidden="true" />
      <span className="sr-only">Search stations</span>
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Search stations"
        autoComplete="off"
        aria-controls={controls}
      />
      {value ? (
        <button type="button" onClick={() => onChange("")} aria-label={clearLabel}>
          <X size={16} aria-hidden="true" />
        </button>
      ) : null}
    </label>
  );
}

const FINDER_LIMIT = 6;

/** Goes straight to a station's guide on either network, from the Explore page. */
export function StationFinder({ stations }: { stations: FinderStation[] }) {
  const [query, setQuery] = useState("");
  const normalizedQuery = normalizeStationName(query);
  const matches = useMemo(() => {
    if (!normalizedQuery) return [];
    const rank = (name: string) => name.startsWith(normalizedQuery) ? 0 : name.includes(` ${normalizedQuery}`) ? 1 : 2;
    return stations
      .map((station) => ({ station, name: normalizeStationName(station.name) }))
      .filter(({ name }) => name.includes(normalizedQuery))
      .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name))
      .slice(0, FINDER_LIMIT)
      .map(({ station }) => station);
  }, [normalizedQuery, stations]);

  return (
    <form
      className={styles.finder}
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        if (matches[0]) window.location.assign(matches[0].href);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") setQuery("");
      }}
    >
      <StationSearchField value={query} onChange={setQuery} controls="station-finder-results" clearLabel="Clear search" large />
      <div id="station-finder-results" className={styles.finderResults} hidden={!normalizedQuery} aria-live="polite">
        {matches.length ? (
          <ul>
            {matches.map((station) => (
              <li key={station.id}>
                <a href={station.href}>
                  <span>{station.name}</span>
                  <small>{station.network}</small>
                  <span className={styles.badgeRow}>
                    {station.lineIds.map((lineId) => <TransitLineBadge key={lineId} lineId={lineId} size={20} decorative />)}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p>No stations match “{query.trim()}”.</p>
        )}
      </div>
    </form>
  );
}

export function StationDirectoryFilter({ stations, lines }: { stations: DirectoryStation[]; lines: DirectoryLine[] }) {
  const [query, setQuery] = useState("");
  const [lineId, setLineId] = useState<string | null>(null);
  const normalizedQuery = normalizeStationName(query);
  const groups = useMemo(() => {
    const byLetter = new Map<string, DirectoryStation[]>();
    const matching = stations
      .filter((station) => (!lineId || station.lineIds.includes(lineId)) && normalizeStationName(station.name).includes(normalizedQuery))
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const station of matching) {
      const letter = station.name[0].toLocaleUpperCase("en-CA");
      byLetter.set(letter, [...(byLetter.get(letter) ?? []), station]);
    }
    return [...byLetter];
  }, [lineId, normalizedQuery, stations]);
  const count = groups.reduce((total, [, members]) => total + members.length, 0);

  return (
    <div>
      <div className={styles.directoryToolbar}>
        <StationSearchField value={query} onChange={setQuery} controls="station-directory-list" clearLabel="Clear station filter" />
        <div className={styles.lineFilter} role="group" aria-label="Filter by line">
          {lines.map((line) => (
            <button
              key={line.id}
              type="button"
              aria-pressed={lineId === line.id}
              aria-label={line.name}
              title={line.name}
              onClick={() => setLineId(lineId === line.id ? null : line.id)}
            >
              <TransitLineBadge lineId={line.id} size={28} decorative />
            </button>
          ))}
        </div>
        <p className={styles.note} aria-live="polite">{count} of {stations.length} Stations</p>
      </div>
      <div id="station-directory-list" className={styles.directory}>
        {groups.map(([letter, members]) => (
          <section key={letter}>
            <h3>{letter}</h3>
            <ul>
              {members.map((station) => (
                <li key={station.id}>
                  <a href={station.href}>
                    <span>{station.name}</span>
                    <span className={styles.badgeRow}>
                      {station.wheelchairAccessible ? (
                        <Image src="/assets/linewatch/accessible.svg" alt="Accessible" width={16} height={16} className={styles.accessibleIcon} />
                      ) : null}
                      {station.lineIds.map((id) => <TransitLineBadge key={id} lineId={id} size={18} decorative />)}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {count === 0 ? (
          <p>{query.trim() ? `No stations match “${query.trim()}”${lineId ? " on this line" : ""}.` : "No stations on this line."}</p>
        ) : null}
      </div>
    </div>
  );
}
