import Image from "next/image";
import type { CSSProperties } from "react";

const LINE_NAMES: Record<string, string> = {
  "line-1": "Yonge-University",
  "line-2": "Bloor-Danforth",
  "line-4": "Sheppard",
  "line-5": "Eglinton",
  "line-6": "Finch West",
  "go-br": "Barrie",
  "go-ki": "Kitchener",
  "go-le": "Lakeshore East",
  "go-lw": "Lakeshore West",
  "go-mi": "Milton",
  "go-rh": "Richmond Hill",
  "go-st": "Stouffville",
  "up-express": "UP Express",
};

const FALLBACK_COLORS: Record<string, { backgroundColor: string; color: string }> = {
  "line-1": { backgroundColor: "#F8C300", color: "#000000" },
  "line-2": { backgroundColor: "#00923F", color: "#ffffff" },
  "line-4": { backgroundColor: "#A21A68", color: "#ffffff" },
  "line-5": { backgroundColor: "#EB8738", color: "#ffffff" },
  "line-6": { backgroundColor: "#969594", color: "#ffffff" },
  "go-br": { backgroundColor: "#155BA0", color: "#ffffff" },
  "go-ki": { backgroundColor: "#138336", color: "#ffffff" },
  "go-le": { backgroundColor: "#EE2722", color: "#ffffff" },
  "go-lw": { backgroundColor: "#8B0A31", color: "#ffffff" },
  "go-mi": { backgroundColor: "#F47216", color: "#ffffff" },
  "go-rh": { backgroundColor: "#27ADEA", color: "#ffffff" },
  "go-st": { backgroundColor: "#774111", color: "#ffffff" },
  "up-express": { backgroundColor: "#4084CD", color: "#ffffff" },
};

function regionalBadgeAssetId(lineId: string) {
  if (lineId === "regional-up") return "up-express";
  if (lineId.startsWith("regional-")) return `go-${lineId.replace("regional-", "")}`;
  return lineId;
}

export function transitLineName(lineId: string) {
  return LINE_NAMES[regionalBadgeAssetId(lineId)];
}

export function transitLineBadgeColors(lineId: string) {
  const assetId = regionalBadgeAssetId(lineId);
  return FALLBACK_COLORS[assetId] ?? { backgroundColor: "#64748b", color: "#ffffff" };
}

const NETWORK_BADGE_LINE_IDS: Record<"ttc" | "regional", readonly string[]> = {
  ttc: ["line-1", "line-2", "line-4", "line-5", "line-6"],
  regional: [
    "regional-br",
    "regional-ki",
    "regional-le",
    "regional-lw",
    "regional-mi",
    "regional-rh",
    "regional-st",
    "regional-up",
  ],
};

const preloadedBadgeImages = new Map<string, HTMLImageElement>();
const preloadedBadgeNetworks = new Set<"ttc" | "regional">();
const badgePreloadPromises = new Map<"ttc" | "regional", Promise<void>>();

export function transitLineBadgeSrc(lineId: string) {
  const assetId = regionalBadgeAssetId(lineId);
  return LINE_NAMES[assetId]
    ? `/assets/linewatch/${assetId}-legend.svg?v=3`
    : null;
}

export function networkLineBadgeSrcs(network: "ttc" | "regional"): string[] {
  return NETWORK_BADGE_LINE_IDS[network]
    .map((lineId) => transitLineBadgeSrc(lineId))
    .filter((src): src is string => Boolean(src));
}

export function areNetworkLineBadgesPreloaded(network: "ttc" | "regional"): boolean {
  return preloadedBadgeNetworks.has(network);
}

/**
 * Preloads and decodes all line badge SVGs for a network so switching map modes
 * paints every sidebar and legend line badge on the very first frame.
 */
export function preloadNetworkLineBadges(network: "ttc" | "regional"): Promise<void> {
  if (typeof window === "undefined" || preloadedBadgeNetworks.has(network)) {
    return Promise.resolve();
  }
  const inFlight = badgePreloadPromises.get(network);
  if (inFlight) return inFlight;

  const srcs = networkLineBadgeSrcs(network);
  const loadOne = (src: string) => new Promise<boolean>((resolve) => {
    const existing = preloadedBadgeImages.get(src);
    if (existing?.complete && existing.naturalWidth > 0) {
      resolve(true);
      return;
    }
    const img = new window.Image();
    img.decoding = "sync";
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (ok) preloadedBadgeImages.set(src, img);
      else preloadedBadgeImages.delete(src);
      resolve(ok);
    };
    img.onload = () => finish(true);
    img.onerror = () => finish(false);
    img.src = src;
    if (typeof img.decode === "function") {
      void img.decode().then(() => finish(true), () => finish(img.complete && img.naturalWidth > 0));
    } else if (img.complete) {
      finish(img.naturalWidth > 0);
    }
  });

  const promise = Promise.all(srcs.map(loadOne)).then((results) => {
    if (results.every(Boolean)) {
      preloadedBadgeNetworks.add(network);
    }
    badgePreloadPromises.delete(network);
  });

  badgePreloadPromises.set(network, promise);
  return promise;
}

type TransitLineBadgeProps = {
  lineId: string;
  lineNumber?: string;
  lineName?: string;
  size?: number;
  className?: string;
  decorative?: boolean;
};

/** The authored TTC-style legend badge, reused at the size required by each surface. */
export function TransitLineBadge({
  lineId,
  lineNumber = lineId.startsWith("go-")
    ? lineId.replace("go-", "").toUpperCase()
    : lineId === "up-express"
    ? "UP"
    : lineId.replace("line-", ""),
  lineName = LINE_NAMES[lineId],
  size = 24,
  className = "",
  decorative = false,
}: TransitLineBadgeProps) {
  const assetId = regionalBadgeAssetId(lineId);
  const resolvedLineName = lineName ?? LINE_NAMES[assetId];
  const label = lineName
    ? lineId.startsWith("line-")
      ? `Line ${lineNumber} ${lineName}`
      : lineName.endsWith("Express")
      ? lineName
      : `${lineName} Line`
    : resolvedLineName
      ? resolvedLineName.endsWith("Express")
        ? resolvedLineName
        : `${resolvedLineName} Line`
      : `Line ${lineNumber}`;
  const src = transitLineBadgeSrc(lineId);

  if (!src) {
    return (
      <span
        className={`transit-line-badge transit-line-badge--fallback ${className}`.trim()}
        style={{
          ...transitLineBadgeColors(lineId),
          "--transit-line-badge-size": `${size}px`,
        } as CSSProperties}
        aria-hidden={decorative || undefined}
        aria-label={decorative ? undefined : label}
        title={decorative ? undefined : label}
      >
        {lineNumber}
      </span>
    );
  }

  return (
    <Image
      src={src}
      alt={decorative ? "" : label}
      title={decorative ? undefined : label}
      width={size}
      height={size}
      loading="eager"
      className={`transit-line-badge ${className}`.trim()}
      style={{
        "--transit-line-badge-size": `${size}px`,
        width: size,
        height: size,
      } as CSSProperties}
      aria-hidden={decorative || undefined}
    />
  );
}
