import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createSavedCommuteReader, keepUnchangedCommutes } from "../src/hooks/useSavedCommutes.ts";

const suspended = { id: "work", impact: { matchedImpacts: [{ id: "lawrence-eglinton" }] } };
const cleared = { id: "work", impact: { matchedImpacts: [] } };

/** A reader whose reads finish when the test says, in whatever order it says. */
function readerWithReads() {
  const reads = [];
  const applied = [];
  const reader = createSavedCommuteReader(
    (result) => applied.push(result.commutes),
    () => new Promise((resolve) => {
      reads.push((commutes) => resolve(commutes
        ? { source: "backend", commutes }
        : { source: "unavailable", commutes: [] }));
    }),
  );
  return { reader, reads, applied };
}

describe("My Commutes refresh", () => {
  it("shows each read, so a cleared alert leaves the card", async () => {
    const { reader, reads, applied } = readerWithReads();
    const first = reader.refresh();
    reads[0]([suspended]);
    await first;
    const second = reader.refresh();
    reads[1]([cleared]);
    await second;
    assert.deepEqual(applied, [[suspended], [cleared]]);
  });

  it("drops a read overtaken by a later one", async () => {
    const { reader, reads, applied } = readerWithReads();
    const older = reader.refresh();
    const newer = reader.refresh();
    reads[1]([cleared]);
    await newer;
    reads[0]([suspended]);
    await older;
    assert.deepEqual(applied, [[cleared]]);
  });

  it("keeps the list when a read fails", async () => {
    const { reader, reads, applied } = readerWithReads();
    const read = reader.refresh();
    reads[0](null);
    await read;
    assert.deepEqual(applied, []);
    assert.equal(reader.shouldRead(false), true, "a tab that has loaded nothing keeps trying");
  });

  it("re-reads when the rider changes a commute during a read, and only then", async () => {
    const { reader, reads, applied } = readerWithReads();
    const overtaken = reader.refresh();
    const reread = reader.noteLocalChange();
    reads[0]([suspended]);
    reads[1]([cleared]);
    await Promise.all([overtaken, reread]);
    assert.deepEqual(applied, [[cleared]]);
    assert.equal(reader.noteLocalChange(), undefined);
    assert.equal(reads.length, 2);
  });

  it("drops a signed-out rider's read, and loads once in a background tab", async () => {
    const { reader, reads, applied } = readerWithReads();
    const read = reader.refresh();
    reader.reset();
    reads[0]([suspended]);
    await read;
    assert.deepEqual(applied, []);

    const next = reader.refresh();
    reads[1]([cleared]);
    await next;
    assert.equal(reader.shouldRead(false), false);
    assert.equal(reader.shouldRead(true), true);
    reader.reset();
    assert.equal(reader.shouldRead(false), true);
  });

  it("keeps the same list when a read brings nothing new", () => {
    const current = [suspended];
    assert.equal(keepUnchangedCommutes(current, structuredClone(current)), current);
    const next = [cleared];
    assert.equal(keepUnchangedCommutes(current, next), next);
  });
});
