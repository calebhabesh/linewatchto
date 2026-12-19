import assert from "node:assert/strict";
import { test } from "node:test";
import { alertCauseReason, causeTitleCase, suppliedAlertCause } from "../src/app/alert-cause.ts";

test("missing and unknown source causes are omitted from presentation", () => {
  for (const cause of [undefined, null, "", " \n ", "Unknown", " unknown CAUSE ", "UNKNOWN_CAUSE", "unknown_ cause", "Unknown   Cause"]) {
    assert.equal(suppliedAlertCause(cause), null);
  }
});

test("supplied causes are preserved without treating narrative uncertainty as a missing value", () => {
  for (const cause of ["Construction", "Signal Problems", "TTC signal issue", "Unknown equipment fault under investigation"]) {
    assert.equal(suppliedAlertCause(` ${cause} `), cause);
  }
});

test("cause reasons drop TTC's closure category prefix", () => {
  assert.equal(alertCauseReason("Closure - Tunnel Improvements"), "Tunnel Improvements");
  assert.equal(alertCauseReason("CLOSURE - Structural Maintenance"), "Structural Maintenance");
  assert.equal(alertCauseReason("Closure: Planned Track Work"), "Planned Track Work");
  assert.equal(alertCauseReason("Planned Track Work"), "Planned Track Work");
  assert.equal(alertCauseReason("Closure"), "Closure");
  assert.equal(alertCauseReason("Unknown"), null);
});

test("cause rows use Title Case, with joining words lowercase unless first", () => {
  assert.equal(causeTitleCase("Equipment issue"), "Equipment Issue");
  assert.equal(causeTitleCase("Person struck by a train"), "Person Struck by a Train");
  assert.equal(causeTitleCase("Police investigation on the tracks"), "Police Investigation on the Tracks");
  assert.equal(causeTitleCase("CN track work"), "CN Track Work");
  assert.equal(causeTitleCase("VIA train traffic"), "VIA Train Traffic");
  assert.equal(causeTitleCase("SIGNAL PROBLEM"), "Signal Problem");
  assert.equal(causeTitleCase("TRACK WORK AT STATION"), "Track Work at Station");
});
