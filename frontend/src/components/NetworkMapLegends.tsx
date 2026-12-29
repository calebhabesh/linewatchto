import type { NetworkId } from "../app/regional-data";
import { LineLegend } from "./LineLegend";
import { MobileLegend } from "./MobileLegend";

export type NetworkMapLegendProps = {
  mode: NetworkId;
  closingSoon: boolean;
  expanded: boolean;
  onToggleExpanded: () => void;
  onAlertClick: (lineId: string) => void;
  onDelayClick: (lineId: string) => void;
  onReducedSpeedZoneClick: (lineId: string) => void;
  onClosureClick: (lineId: string) => void;
  onLineClick: (lineId: string) => void;
  /** Whether a phone shows its legend over the view that is open (`mobileMapChrome`). */
  mobileShown?: boolean;
};

export function NetworkMapLegend({
  mode,
  closingSoon,
  expanded,
  onToggleExpanded,
  onAlertClick,
  onDelayClick,
  onReducedSpeedZoneClick,
  onClosureClick,
  onLineClick,
  mobileShown = true,
}: NetworkMapLegendProps) {
  const isRegional = mode === "regional";
  return (
    <>
      <aside
        className={`desktop-map-legend absolute right-6 z-20 pointer-events-none ${
          isRegional ? "desktop-map-legend--regional bottom-7" : "bottom-7"
        }`}
      >
        <LineLegend
          mode={mode}
          onLineClick={onLineClick}
          onAlertClick={onAlertClick}
          onDelayClick={onDelayClick}
          onReducedSpeedZoneClick={onReducedSpeedZoneClick}
          onClosureClick={onClosureClick}
        />
      </aside>
      {mobileShown ? (
        <MobileLegend
          mode={mode}
          closingSoon={closingSoon}
          expanded={expanded}
          onToggleExpanded={onToggleExpanded}
          onLineClick={onLineClick}
        />
      ) : null}
    </>
  );
}
