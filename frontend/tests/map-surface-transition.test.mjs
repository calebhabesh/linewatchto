import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startMapSurfaceTransition } from '../src/app/map-surface-transition.ts';

function mapSurface() {
  const animations = [];
  const surface = {
    dataset: {},
    animate() { throw new Error('Shared controls must never fade'); },
    querySelector() { return artwork; },
  };
  const artwork = {
    animate(keyframes, options) {
      const completion = Promise.withResolvers();
      const animation = { keyframes, options, finished: completion.promise,
        complete: completion.resolve, cancel: () => completion.reject(new Error('cancelled')) };
      animations.push(animation);
      return animation;
    },
  };
  return { surface, animations };
}
const tick = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

test('keeps the current map visible until preparation finishes, then fades without translation', async () => {
  const { surface, animations } = mapSurface();
  const preparation = Promise.withResolvers();
  let updates = 0;
  const transition = startMapSurfaceTransition(surface, {
    prepare: () => preparation.promise, update: () => updates++,
  });
  assert.equal(surface.dataset.mapSurfaceTransition, 'loading');
  assert.equal(animations.length, 0);
  assert.equal(updates, 0);
  preparation.resolve();
  await tick();
  assert.deepEqual(animations[0].keyframes, [{ opacity: 1 }, { opacity: 0 }]);
  assert.equal(animations[0].options.duration, 100);
  animations[0].complete();
  await tick();
  assert.equal(updates, 1);
  assert.deepEqual(animations[1].keyframes, [{ opacity: 0 }, { opacity: 1 }]);
  assert.equal(animations[1].options.duration, 150);
  animations[1].complete();
  await transition.finished;
  assert.deepEqual(surface.dataset, {});
});

test('cancelling preparation cannot commit a stale choice or erase a replacement transition', async () => {
  const { surface, animations } = mapSurface();
  let updates = 0;
  const first = startMapSurfaceTransition(surface, { prepare: () => new Promise(() => {}), update: () => updates++ });
  first.cancel();
  const second = startMapSurfaceTransition(surface, { prepare: () => new Promise(() => {}), update: () => updates++ });
  await first.finished;
  assert.equal(updates, 0);
  assert.equal(animations.length, 0);
  assert.equal(surface.dataset.mapSurfaceTransition, 'loading');
  second.cancel();
  await second.finished;
  assert.deepEqual(surface.dataset, {});
});

test('a preparation failure retains the current network and releases the transition', async () => {
  const { surface, animations } = mapSurface();
  let updates = 0;
  const transition = startMapSurfaceTransition(surface, {
    prepare: () => Promise.reject(new Error('unavailable')), update: () => updates++,
  });
  await assert.rejects(transition.finished, /unavailable/);
  assert.equal(updates, 0);
  assert.equal(animations.length, 0);
  assert.deepEqual(surface.dataset, {});
});

test('preparation has a bounded timeout without hiding or committing the destination', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { surface, animations } = mapSurface();
  let updates = 0;
  const transition = startMapSurfaceTransition(surface, { prepare: () => new Promise(() => {}), update: () => updates++ });
  const result = assert.rejects(transition.finished, /timed out/);
  t.mock.timers.tick(12000);
  await result;
  assert.equal(updates, 0);
  assert.equal(animations.length, 0);
  assert.deepEqual(surface.dataset, {});
});

test('reduced motion still prepares the map but commits without animations', async () => {
  const { surface, animations } = mapSurface();
  let updates = 0;
  const transition = startMapSurfaceTransition(surface, { prepare: async () => {}, update: () => updates++, reducedMotion: true });
  await transition.finished;
  assert.equal(updates, 1);
  assert.equal(animations.length, 0);
  assert.deepEqual(surface.dataset, {});
});

test('geographic layer replacement waits for rendered sources before fading in', async () => {
  const { surface, animations } = mapSurface();
  const fades = [];
  const transition = startMapSurfaceTransition(surface, {
    prepare: async () => {}, update: () => {}, waitForReady: true,
    fade: { fade: async opacity => { fades.push(opacity); }, reset() {} },
  });
  transition.mapReady(); // An outgoing map's readiness is irrelevant.
  await tick();
  assert.deepEqual(fades, [0]);
  transition.mapReady();
  await transition.finished;
  assert.deepEqual(fades, [0, 1]);
  assert.equal(animations.length, 0);
});

test('companion elements crossfade in lockstep with the map and clean up on finish, cancel, and reduced motion', async () => {
  function fakeCompanion() {
    const calls = [];
    return {
      calls,
      animate(keyframes, options) {
        const record = { keyframes, options, paused: false, played: false, cancelled: false };
        calls.push(record);
        return {
          pause() { record.paused = true; },
          play() { record.played = true; record.paused = false; },
          cancel() { record.cancelled = true; },
        };
      },
    };
  }

  // 1. Synchronized 100ms out -> midpoint update -> paused while waiting -> 150ms in.
  const { surface, animations } = mapSurface();
  const sidebarBody = fakeCompanion();
  let updates = 0;
  const transition = startMapSurfaceTransition(surface, {
    prepare: async () => {},
    update: () => updates++,
    waitForReady: true,
    companions: () => [sidebarBody],
  });
  await tick();
  assert.equal(sidebarBody.calls.length, 1);
  assert.deepEqual(sidebarBody.calls[0].keyframes, [{ opacity: 1 }, { opacity: 0 }]);
  assert.equal(sidebarBody.calls[0].options.duration, 100);
  assert.equal(sidebarBody.calls[0].paused, false);
  animations[0].complete();
  await tick();
  assert.equal(updates, 1);
  // Incoming fade is attached and paused at opacity 0 until mapReady resolves.
  assert.equal(sidebarBody.calls.length, 2);
  assert.equal(sidebarBody.calls[0].cancelled, true);
  assert.deepEqual(sidebarBody.calls[1].keyframes, [{ opacity: 0 }, { opacity: 1 }]);
  assert.equal(sidebarBody.calls[1].options.duration, 150);
  assert.equal(sidebarBody.calls[1].paused, true);
  assert.equal(sidebarBody.calls[1].played, false);
  transition.mapReady();
  await tick();
  assert.equal(sidebarBody.calls[1].played, true);
  assert.equal(sidebarBody.calls[1].paused, false);
  animations[1].complete();
  await transition.finished;
  assert.equal(sidebarBody.calls[1].cancelled, true);

  // 2. Cancelling mid-fade cancels companion animations immediately.
  const { surface: surface2 } = mapSurface();
  const cancelledCompanion = fakeCompanion();
  const midFade = startMapSurfaceTransition(surface2, {
    prepare: async () => {},
    update: () => {},
    companions: () => [cancelledCompanion],
  });
  await tick();
  assert.equal(cancelledCompanion.calls.length, 1);
  assert.equal(cancelledCompanion.calls[0].cancelled, false);
  midFade.cancel();
  assert.equal(cancelledCompanion.calls[0].cancelled, true);
  await midFade.finished;

  // 3. Reduced motion skips companion animations entirely.
  const { surface: surface3 } = mapSurface();
  const stillCompanion = fakeCompanion();
  const reduced = startMapSurfaceTransition(surface3, {
    prepare: async () => {},
    update: () => {},
    reducedMotion: true,
    companions: () => [stillCompanion],
  });
  await reduced.finished;
  assert.equal(stillCompanion.calls.length, 0);
});
