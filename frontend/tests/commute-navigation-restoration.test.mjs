import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { readShellSource } from "./helpers/shell-source.mjs";

const shellSource = readShellSource();
const panelSource = readFileSync(new URL("../src/components/SavedCommutesPanel.tsx", import.meta.url), "utf8");
const cardSource = readFileSync(new URL("../src/components/SavedCommuteCard.tsx", import.meta.url), "utf8");
const navSource = readFileSync(new URL("../src/hooks/useNavigationTransitions.ts", import.meta.url), "utf8");

describe("My Commutes navigation and state restoration", () => {
  it("preserves sort, network filter, selected legs, expanded stops, and disclosures across navigation in LineWatchShell", () => {
    assert.match(shellSource, /const \[commutesSortBy, setCommutesSortBy\] = useState<SavedCommuteSort>\("impact"\);/);
    assert.match(shellSource, /const \[commutesNetworkFilter, setCommutesNetworkFilter\] = useState<AccountNetworkFilter>\("all"\);/);
    assert.match(shellSource, /const \[commutesSelectedLegIds, setCommutesSelectedLegIds\] = useState<Record<string, AccountCommuteLegId>>\(\{\}\);/);
    assert.match(shellSource, /const \[commutesExpandedCommuteId, setCommutesExpandedCommuteId\] = useState<string \| null>\(null\);/);
    assert.match(shellSource, /const \[commutesExpandedImpactDisclosures, setCommutesExpandedImpactDisclosures\]/);
    assert.match(shellSource, /handleCommutesToggleImpactDisclosure/);

    assert.match(shellSource, /sortBy=\{commutesSortBy\}/);
    assert.match(shellSource, /onSortByChange=\{setCommutesSortBy\}/);
    assert.match(shellSource, /networkFilter=\{commutesNetworkFilter\}/);
    assert.match(shellSource, /onNetworkFilterChange=\{setCommutesNetworkFilter\}/);
    assert.match(shellSource, /selectedLegIds=\{commutesSelectedLegIds\}/);
    assert.match(shellSource, /onSelectedLegIdsChange=\{setCommutesSelectedLegIds\}/);
    assert.match(shellSource, /expandedCommuteId=\{commutesExpandedCommuteId\}/);
    assert.match(shellSource, /onExpandedCommuteIdChange=\{setCommutesExpandedCommuteId\}/);
    assert.match(shellSource, /expandedImpactDisclosures=\{commutesExpandedImpactDisclosures\}/);
    assert.match(shellSource, /onToggleImpactDisclosure=\{handleCommutesToggleImpactDisclosure\}/);
  });

  it("supports controlled state props in SavedCommutesPanel", () => {
    assert.match(panelSource, /sortBy\?: SavedCommuteSort;/);
    assert.match(panelSource, /onSortByChange\?: \(sort: SavedCommuteSort\) => void;/);
    assert.match(panelSource, /networkFilter\?: AccountNetworkFilter;/);
    assert.match(panelSource, /onNetworkFilterChange\?: \(filter: AccountNetworkFilter\) => void;/);
    assert.match(panelSource, /selectedLegIds\?: Record<string, AccountCommuteLegId>;/);
    assert.match(panelSource, /onSelectedLegIdsChange\?:/);
    assert.match(panelSource, /expandedCommuteId\?: string \| null;/);
    assert.match(panelSource, /onExpandedCommuteIdChange\?:/);
    assert.match(panelSource, /expandedImpactDisclosures\?: Record<string, boolean>;/);
    assert.match(panelSource, /onToggleImpactDisclosure\?: \(key: string, isOpen: boolean\) => void;/);

    assert.match(panelSource, /const sortBy = propSortBy \?\? internalSortBy;/);
    assert.match(panelSource, /const networkFilter = propNetworkFilter \?\? internalNetworkFilter;/);
    assert.match(panelSource, /const selectedLegIds = propSelectedLegIds \?\? internalSelectedLegIds;/);
    assert.match(panelSource, /const expandedCommuteId = propExpandedCommuteId !== undefined \? propExpandedCommuteId : internalExpandedCommuteId;/);
    assert.match(panelSource, /const expandedImpactDisclosures = propExpandedImpactDisclosures \?\? internalExpandedImpactDisclosures;/);
  });

  it("resets commutePathPreview cleanly when returning to commutes via dialog back or popstate", () => {
    // A preview returns to its own panel: My Commutes, or Alert History for a past alert.
    assert.match(navSource, /const returningFromPreview = Boolean\(leavingPreview\) && targetView === pathPreviewReturnView\(leavingPreview!\);/);
    assert.match(navSource, /if \(returningFromPreview\) \{[\s\S]*?commutePathPreviewRef\.current = null;\s*setCommutePathPreview\(null\);/);
    assert.match(navSource, /if \(preview && previous\.view === pathPreviewReturnView\(preview\)\) \{[\s\S]*?commutePathPreviewRef\.current = null;\s*setCommutePathPreview\(null\);/);
    assert.match(navSource, /if \(commutePathPreviewRef\.current\) \{\s*const returnView = pathPreviewReturnView\(commutePathPreviewRef\.current\);[\s\S]*?commutePathPreviewRef\.current = null;\s*setCommutePathPreview\(null\);\s*setActiveView\(returnView\);/);
  });

  it("deletes a commute without triggering navigation animation when already in commutes panel", () => {
    assert.match(navSource, /const returnView = preview \? pathPreviewReturnView\(preview\) : "commutes";/);
    assert.match(shellSource + navSource, /if \(activeViewRef\.current === returnView\) \{\s*commutePathPreviewRef\.current = null;\s*setCommutePathPreview\(null\);/);
    assert.match(panelSource, /if \(viewedCommuteId === id\) \{\s*onClearViewedPath\(id\);\s*\}/);
  });

  it("records lastInteractedCommuteId and restores scroll to exact card on back from edit view", () => {
    assert.match(panelSource, /const lastInteractedCommuteIdRef = useRef<string \| null>\(null\);/);
    assert.match(panelSource, /lastInteractedCommuteIdRef\.current = commute\.id;/);
    assert.match(cardSource, /data-commute-card-id=\{commute\.id\}/);
    assert.match(panelSource, /card\.scrollIntoView\(\{/);
  });

  it("lifts and preserves focusedCommuteId across disruption map drill-down and back navigation", () => {
    assert.match(navSource, /const \[commutesFocusedCommuteId, setCommutesFocusedCommuteId\] = useState<string \| null>\(null\);/);
    assert.match(shellSource, /setCommutesFocusedCommuteId\(commute\.id\);/);
    assert.match(shellSource, /focusedCommuteId=\{commutesFocusedCommuteId\}/);
    assert.match(shellSource, /onFocusedCommuteIdChange=\{setCommutesFocusedCommuteId\}/);
    assert.match(panelSource, /focusedCommuteId\?: string \| null;/);
    assert.match(panelSource, /const rawTarget = focusedCommuteId \|\| lastInteractedCommuteIdRef\.current \|\| viewedCommuteId;/);
  });

  it("preserves active commute draft and create tab across notification settings drill-down and back navigation", () => {
    assert.match(shellSource, /const \[commutesDraft, setCommutesDraft\] = useState<SavedCommuteDraft \| null>\(\(\) => persistedCommuteDraftStore\.current\);/);
    assert.match(shellSource, /if \(activeView !== "commutes" && activeView !== "notifications"\) \{[\s\S]*?setCommutesActiveTab\("saved"\);[\s\S]*?setCommutesDraft\(null\);/);
    assert.match(shellSource, /draft=\{commutesDraft\}/);
    assert.match(shellSource, /onDraftChange=\{setCommutesDraft\}/);
    assert.match(panelSource, /draft\?: SavedCommuteDraft \| null;/);
    assert.match(panelSource, /onDraftChange\?: \(draft: SavedCommuteDraft \| null\) => void;/);
    assert.match(panelSource, /const initialDraft = propDraft \?\? persistedCommuteDraftStore\.current;/);
    assert.match(panelSource, /setPersistedCommuteDraft\(nextDraft\);/);
    assert.match(panelSource, /setPersistedCommuteDraft\(null\);/);
    assert.match(panelSource, /\+ Add Commute/);
    assert.doesNotMatch(panelSource, /\+ Add Route/);
  });

  it("keeps a viewed commute route on a tap on open map, which deselects with a null station", () => {
    const stationHandler = navSource.match(/const handleSelectStationId = useCallback\([\s\S]*?\n {2}\}, \[/)?.[0] ?? "";
    assert.ok(stationHandler, "handleSelectStationId should be found");
    // Only opening a station replaces the route on view.
    assert.match(stationHandler, /if \(id\) \{\s*commutePathPreviewRef\.current = null;\s*setCommutePathPreview\(null\);\s*\}\s*\}, \[$/);
    assert.equal(stationHandler.match(/setCommutePathPreview\(null\)/g)?.length, 1);
  });
});
