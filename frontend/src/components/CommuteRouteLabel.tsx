import { Fragment } from "react";
import { ArrowRight } from "lucide-react";
import type { AccountCommutePathPreview } from "../app/commute-data";
import type { NetworkId } from "../app/regional-data";

const PART_NETWORK_NAMES: Record<NetworkId, string> = { ttc: "TTC", regional: "GO & UP" };

export function CommuteRouteLabel({ label }: { label: string }) {
  const stations = label.split(/\s*(?:→|-\s*>)\s*/);
  if (stations.length !== 2) return label;
  return (
    <>
      {stations[0]}{" "}
      <ArrowRight className="commute-route-direction-arrow" size={16} strokeWidth={3} aria-hidden="true" />
      <span className="sr-only"> → </span>{" "}{stations[1]}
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
  arrow = true,
  wholeRoute = false,
}: {
  preview: AccountCommutePathPreview;
  /** Draw the route's arrow as an icon; the embedded card banner keeps the text arrow. */
  arrow?: boolean;
  /** Name a cross-network commute's whole leg (Map View draws every part), not the part shown. */
  wholeRoute?: boolean;
}) {
  const routeLabel = wholeRoute && preview.legRouteLabel ? preview.legRouteLabel : preview.routeLabel;
  const name = preview.chipLabel ? null : preview.label.trim();
  const showName = Boolean(name) && name !== routeLabel;
  return (
    <>
      <span className="commute-path-preview-chip__heading">
        <span className="commute-path-preview-chip__caption">
          Viewing{preview.chipLabel ? ` ${preview.chipLabel}` : null}
          <span className="commute-path-preview-chip__colon">{preview.chipLabel || showName ? ":" : null}</span>
        </span>
        {showName ? <>{" "}<span className="commute-path-preview-chip__name">{name}</span></> : null}
      </span>{" "}
      <strong>{arrow ? <CommuteRouteLabel label={routeLabel} /> : routeLabel}</strong>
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
  wholeRoute = false,
}: {
  preview: AccountCommutePathPreview;
  onShowPart: (networkId: NetworkId) => void;
  /** Map View draws every part at once; pressing a part switches which network's lines and alerts show. */
  wholeRoute?: boolean;
}) {
  const parts = preview.parts ?? [];
  if (parts.length < 2) return null;
  return (
    <span className="commute-preview-parts" role="group" aria-label={wholeRoute ? "Route networks" : "Route parts, one map each"}>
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
              aria-label={active
                ? (wholeRoute ? `Showing ${name} lines and alerts` : `Showing the ${name} part`)
                : (wholeRoute ? `Switch map to ${name} lines and alerts` : `Show the ${name} part on the ${name} map`)}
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
 * Floating map preview banner shared by the System Maps and Map View: shows the
 * previewed commute or alert route, cross-network part switcher when applicable,
 * and a Back action returning to the originating panel.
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
  return (
    <div
      className="commute-path-preview-chip"
      role="status" aria-live="polite" data-map-chooser-keepout>
      <span>
        <CommutePreviewChipText preview={preview} wholeRoute={wholeRoute} />
        {onShowPart ? <CommutePreviewPartSwitch preview={preview} onShowPart={onShowPart} wholeRoute={wholeRoute} /> : null}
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
