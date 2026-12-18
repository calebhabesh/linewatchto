import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canWarmWebGL2InWorker, warmWebGL2Context } from "../src/components/webgl-context-warmup.ts";

describe("worker WebGL2 warm-up", () => {
  it("does nothing where workers, OffscreenCanvas or WebGL2 are missing", async () => {
    assert.equal(canWarmWebGL2InWorker(), false);
    assert.equal(await warmWebGL2Context(), false);
  });

  it("warms once per page in a Blob worker, and lets the worker go", async () => {
    const workers = [];
    const revoked = [];
    class FakeWorker {
      constructor(url) {
        this.url = url;
        this.terminated = false;
        workers.push(this);
      }
      postMessage() {
        queueMicrotask(() => this.onmessage?.({ data: true }));
      }
      terminate() {
        this.terminated = true;
      }
    }
    const saved = {
      window: globalThis.window, Worker: globalThis.Worker, OffscreenCanvas: globalThis.OffscreenCanvas,
      createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL,
    };
    globalThis.window = { WebGL2RenderingContext: function WebGL2RenderingContext() {}, setTimeout, clearTimeout };
    globalThis.Worker = FakeWorker;
    globalThis.OffscreenCanvas = function OffscreenCanvas() {};
    URL.createObjectURL = () => "blob:warmup";
    URL.revokeObjectURL = (url) => revoked.push(url);
    try {
      const first = warmWebGL2Context();
      assert.equal(warmWebGL2Context(), first);
      assert.equal(await first, true);
      assert.equal(await warmWebGL2Context(), true);
      assert.equal(workers.length, 1);
      assert.equal(workers[0].url, "blob:warmup");
      assert.equal(workers[0].terminated, true);
      assert.deepEqual(revoked, ["blob:warmup"]);
    } finally {
      globalThis.window = saved.window;
      globalThis.Worker = saved.Worker;
      globalThis.OffscreenCanvas = saved.OffscreenCanvas;
      URL.createObjectURL = saved.createObjectURL;
      URL.revokeObjectURL = saved.revokeObjectURL;
    }
  });
});
