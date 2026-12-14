import { Fragment } from "react";
import { ArrowRight, ChevronRight, Footprints } from "lucide-react";
import type { AccountCommutePathPreview } from "../app/commute-data";
import { formatEstimateDuration } from "../app/commute-duration";
import type { NetworkId } from "../app/regional-data";
import { TransitLineBadge } from "./TransitLineBadge";

const PART_NETWORK_NAMES: Record<NetworkId, string> = { ttc: "TTC", regional: "GO & UP" };

export function AccountNetworkBadge({ networkId }: { networkId: NetworkId }) {
  return <span className={`account-network-badge ${networkId}`}>{PART_NETWORK_NAMES[networkId]}</span>;
}

/** "Old Elm to St Patrick" only repeats "Old Elm → St Patrick". */
function sameRoute(name: string, routeLabel: string) {
  const normalize = (value: string) => value.replace(/\s*(?:→|-\s*>|\bto\b)\s*/gi, " → ").trim().toLowerCase();
  return normalize(name) === normalize(routeLabel);
}

export function CommuteRouteLabel({ label }: { label: string }) {
  const stations = label.split(/\s*(?:→|-\s*>)\s*/);
  if (stations.length !== 2) return label;
  return <StationToStation from={stations[0]} to={stations[1]} />;
}

/** Two stations in travel order, with the arrow as an icon: the UI fonts have no "→". */
export function StationToStation({ from, to }: { from: string; to: string }) {
  return (
    <>
      {from}{" "}
      <ArrowRight className="commute-route-direction-arrow" size={16} strokeWidth={3} aria-hidden="true" />
      <span className="sr-only"> → </span>{" "}{to}
    </>
  );
}

/**
 * The "Viewing" chip's text: its caption with, beside it, the saved commute's
 * name when it is one (an Alert History preview names itself in the caption instead), and the
 * route. A name that only repeats the route is left out.
 */
export function CommutePreviewChipText({
  preview,
  wholeRoute = false,
}: {
  preview: AccountCommutePathPreview;
  /** Name a cross-network commute's whole leg (Map View draws every part), not the part shown. */
  wholeRoute?: boolean;
}) {
  const routeLabel = wholeRoute && preview.legRouteLabel ? preview.legRouteLabel : preview.routeLabel;
  const name = preview.chipLabel ? null : preview.label.trim();
  const showName = Boolean(name) && !sameRoute(name ?? "", routeLabel);
  return (
    <>
      <span className="commute-path-preview-chip__heading">
        <span className="commute-path-preview-chip__caption">
          Viewing{preview.chipLabel ? ` ${preview.chipLabel}` : null}
          <span className="commute-path-preview-chip__colon">{preview.chipLabel || showName ? ":" : null}</span>
        </span>
        {showName ? <>{" "}<span className="commute-path-preview-chip__name">{name}</span></> : null}
      </span>{" "}
      <strong><CommuteRouteLabel label={routeLabel} /></strong>
    </>
  );
}

/**
 * A cross-network commute's parts in travel order ("GO & UP → TTC"), for a System Map, which
 * shows one network: the part on view is pressed, and pressing the other switches to that
 * network's map with its part drawn.
 */
export function CommutePreviewPartSwitch({
  preview,
  onShowPart,
}: {
  preview: AccountCommutePathPreview;
  onShowPart: (networkId: NetworkId) => void;
}) {
  const parts = preview.parts ?? [];
  if (parts.length < 2) return null;
  return (
    <span className="commute-preview-parts" role="group" aria-label="Route parts, one map each">
      {parts.map((part, index) => {
        const active = part.networkId === preview.networkId;
        const name = PART_NETWORK_NAMES[part.networkId];
        return (
          <Fragment key={part.networkId}>
            {index > 0 ? <ArrowRight className="commute-preview-parts__arrow" size={14} strokeWidth={3} aria-hidden="true" /> : null}
            <button
              type="button"
              className={`commute-preview-part ${part.networkId}`}
              aria-pressed={active}
              aria-label={active ? `Showing the ${name} part` : `Show the ${name} part on the ${name} map`}
              onClick={(event) => {
                event.stopPropagation();
                if (!active) onShowPart(part.networkId);
              }}
            >
              {name}
              {part.walkOnly ? <span className="commute-preview-part__walk">Walk</span> : null}
            </button>
          </Fragment>
        );
      })}
    </span>
  );
}

/**
 * Map View draws a cross-network commute whole, each stretch in its line's colour, so its banner
 * lists the parts in travel order as route planners do: each part's line badges (the colours on
 * the map) and stations, the walk between, a chevron before each step. Pressing a part frames it
 * and shows its network's lines and alerts; the part whose network is on view is marked current.
 */
export function CommutePreviewItinerary({
  preview,
  onShowPart,
}: {
  preview: AccountCommutePathPreview;
  onShowPart?: (networkId: NetworkId) => void;
}) {
  const parts = preview.parts ?? [];
  if (parts.length < 2) return null;
  const walk = preview.transferWalk;
  const walkKind = walk?.outdoor ? "Street Walk" : "Walk";
  const walkLabel = walk?.walkSeconds ? `${formatEstimateDuration(walk.walkSeconds)} ${walkKind}` : walkKind;
  const chevron = <ChevronRight className="commute-preview-itinerary__chevron" size={14} strokeWidth={3} aria-hidden="true" />;
  return (
    <ol className="commute-preview-itinerary" aria-label="Route parts">
      {parts.map((part, index) => {
        const stations = part.walkOnly ? part.fromStationName : `${part.fromStationName} → ${part.toStationName}`;
        const content = (
          <>
            {part.lineIds.length > 0
              ? (
                <span className="commute-preview-itinerary__lines">
                  {part.lineIds.map((lineId) => <TransitLineBadge key={lineId} lineId={lineId} size={20} decorative />)}
                </span>
              )
              : <AccountNetworkBadge networkId={part.networkId} />}
            <span className="commute-preview-itinerary__stations">
              {part.walkOnly ? stations : <CommuteRouteLabel label={stations} />}
            </span>
          </>
        );
        return (
          <Fragment key={`${part.networkId}-${index}`}>
            {index > 0 ? (
              <li className="commute-preview-itinerary__walk">
                {chevron}
                <Footprints size={13} strokeWidth={2.5} aria-hidden="true" />
                {walkLabel}
              </li>
            ) : null}
            <li className="commute-preview-itinerary__step">
              {index > 0 ? chevron : null}
              {onShowPart ? (
                <button
                  type="button"
                  className={`commute-preview-itinerary__part ${part.networkId}`}
                  aria-current={part.networkId === preview.networkId ? "true" : undefined}
                  aria-label={`Show ${PART_NETWORK_NAMES[part.networkId]}, ${stations.replace(" → ", " to ")}, on the map`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onShowPart(part.networkId);
                  }}
                >
                  {content}
                </button>
              ) : <span className="commute-preview-itinerary__part">{content}</span>}
            </li>
          </Fragment>
        );
      })}
    </ol>
  );
}

/**
 * Floating map preview banner shared by the System Maps and Map View: shows the
 * previewed commute or alert route, a cross-network commute's parts (a switch on
 * the System Map, an itinerary in Map View), and a Back action returning to the
 * originating panel.
 */
export function CommutePathPreviewChip({
  preview,
  wholeRoute = false,
  onShowPart,
  onClear,
}: {
  preview: AccountCommutePathPreview;
  wholeRoute?: boolean;
  onShowPart?: (networkId: NetworkId) => void;
  onClear?: () => void;
}) {
  const itinerary = wholeRoute && (preview.parts?.length ?? 0) >= 2;
  return (
    <div
      className="commute-path-preview-chip"
      role="status" aria-live="polite" data-map-chooser-keepout>
      <span>
        {itinerary ? (
          <>
            <span className="commute-path-preview-chip__heading">
              <span className="commute-path-preview-chip__caption">Viewing</span>{" "}
              <span className="commute-path-preview-chip__name">{preview.label.trim() || preview.legRouteLabel}</span>
            </span>
            <CommutePreviewItinerary preview={preview} onShowPart={onShowPart} />
          </>
        ) : (
          <>
            <CommutePreviewChipText preview={preview} wholeRoute={wholeRoute} />
            {onShowPart ? <CommutePreviewPartSwitch preview={preview} onShowPart={onShowPart} /> : null}
          </>
        )}
      </span>
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onClear?.();
        }}
        aria-label={preview.returnView === "alert-history" ? "Back to Alert History" : "Back to My Commutes"}
      >
        Back
      </button>
    </div>
  );
}

/**
 * A notice no longer listed, framed on the Map View from Alert History (plan
 * 18): the cleared alert's banner, captioned so the selection is never read
 * as current service, with Back to the history.
 */
export function PastNoticeChip({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div
      className="commute-path-preview-chip commute-path-preview-chip--notice"
      role="status" aria-live="polite" data-map-chooser-keepout data-past-notice-chip>
      <span>
        <span className="commute-path-preview-chip__heading">
          <span className="commute-path-preview-chip__caption">
            Viewing Past Notice<span className="commute-path-preview-chip__colon">:</span>
          </span>
        </span>{" "}
        <strong>{title}</strong>
      </span>
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onBack();
        }}
        aria-label="Back to Alert History"
      >
        Back
      </button>
    </div>
  );
}
