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
  /** A GO/UP line's Unverified Notices icon: its panel, open on those notices. */
  onAdvisoryClick: (lineId: string) => void;
  onLineClick: (lineId: string) => void;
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
  onAdvisoryClick,
  onLineClick,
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
          onAdvisoryClick={onAdvisoryClick}
        />
      </aside>
      <MobileLegend
        mode={mode}
        closingSoon={closingSoon}
        expanded={expanded}
        onToggleExpanded={onToggleExpanded}
        onLineClick={onLineClick}
      />
    </>
  );
}
