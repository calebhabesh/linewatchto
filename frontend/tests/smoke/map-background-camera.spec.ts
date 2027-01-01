import { test, expect, type Page } from '@playwright/test';
import { installDismissedTransientUi, setStubMode } from './test-support';

async function flushFrames(page: Page) {
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

for (const network of ['ttc', 'regional'] as const) {
  test(`${network} camera discards interrupted pointers and queued hidden gestures`, async ({ page, request, isMobile }) => {
    if (!isMobile) await page.setViewportSize({ width: 2048, height: 1164 });
    await setStubMode(request, 'seeded');
    await installDismissedTransientUi(page);
    await page.addInitScript(value => localStorage.setItem('linewatch-default-network-v1', value), network);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const stage = page.locator(`[data-system-map=${network}] .map-stage`);
    await expect(stage).toHaveAttribute('data-raster-map-ready', 'true');
    await page.getByRole('button', { name: 'Center map view', exact: true }).click();
    const viewport = stage.locator('..');
    const pointer = { pointerId: 82, pointerType: isMobile ? 'touch' : 'mouse', isPrimary: true, button: 0, buttons: 1 };

    const interruptions = isMobile
      ? (['blur', 'hidden', 'pagehide', 'lost capture'] as const)
      : (['blur', 'hidden', 'pagehide', 'lost capture', 'released mouse'] as const);

    for (const interruption of interruptions) {
      await viewport.dispatchEvent('pointerdown', { ...pointer, clientX: 200, clientY: 250 });
      await viewport.dispatchEvent('pointermove', { ...pointer, clientX: 230, clientY: 270 });
      await flushFrames(page);
      const before = await stage.evaluate(element => element.style.transform);
      await viewport.evaluate((element, interruption) => {
        if (interruption === 'hidden') {
          Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
          document.dispatchEvent(new Event('visibilitychange'));
        } else if (interruption === 'blur') {
          window.dispatchEvent(new Event('blur'));
        } else if (interruption === 'pagehide') {
          window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
        } else if (interruption === 'lost capture') {
          element.dispatchEvent(new PointerEvent('lostpointercapture', { bubbles: true, pointerId: 82 }));
        } else {
          element.dispatchEvent(new PointerEvent('pointermove', {
            bubbles: true, pointerId: 82, pointerType: 'mouse', buttons: 0, clientX: 320, clientY: 390,
          }));
        }
      }, interruption);
      await expect(page.locator(`[data-system-map=${network}]`))
        .toHaveAttribute('data-map-gesture-active', 'false');
      // Late movement must not continue the old drag while hidden or after returning.
      await viewport.dispatchEvent('pointermove', { ...pointer, clientX: 320, clientY: 390 });
      await flushFrames(page);
      expect(await stage.evaluate(element => element.style.transform), interruption).toBe(before);
      await page.evaluate(() => {
        delete (document as unknown as Record<string, unknown>).visibilityState;
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
      });
      await viewport.dispatchEvent('pointermove', { ...pointer, buttons: 0, clientX: 350, clientY: 420 });
      await expect.poll(() => stage.evaluate(element => element.style.transform)).toBe(before);
      await expect(page.locator(`[data-system-map=${network}]`))
        .toHaveAttribute('data-map-gesture-active', 'false');
      // A new gesture still works after the interrupted one is discarded.
      await viewport.dispatchEvent('pointerdown', { ...pointer, clientX: 200, clientY: 250 });
      await viewport.dispatchEvent('pointermove', { ...pointer, clientX: 250, clientY: 280 });
      await viewport.dispatchEvent('pointerup', { ...pointer, buttons: 0, clientX: 250, clientY: 280 });
      await expect.poll(() => stage.evaluate(element => element.style.transform)).not.toBe(before);
    }

    // Queued drag and pinch frames are discarded when the page becomes hidden.
    for (const gesture of ['drag', 'pinch'] as const) {
      await page.getByRole('button', { name: 'Center map view', exact: true }).click();
      await flushFrames(page);
      const before = await stage.evaluate(element => element.style.transform);
      await viewport.evaluate((viewportEl, gesture) => {
        const touch = { bubbles: true, pointerId: 82, pointerType: 'touch', button: 0, buttons: 1, clientX: 200, clientY: 250 };
        viewportEl.dispatchEvent(new PointerEvent('pointerdown', touch));
        if (gesture === 'pinch') {
          viewportEl.dispatchEvent(new PointerEvent('pointerdown', { ...touch, pointerId: 83, clientX: 250 }));
        }
        viewportEl.dispatchEvent(new PointerEvent('pointermove', { ...touch, clientX: 120, clientY: 180 }));
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
      }, gesture);
      await flushFrames(page);
      expect(await stage.evaluate(element => element.style.transform), gesture).toBe(before);
      await page.evaluate(() => {
        delete (document as unknown as Record<string, unknown>).visibilityState;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      for (const pointerId of [82, 83]) {
        await viewport.dispatchEvent('pointermove', {
          pointerId, pointerType: 'touch', buttons: 1, clientX: 300, clientY: 400,
        });
      }
      await flushFrames(page);
      expect(await stage.evaluate(element => element.style.transform), gesture).toBe(before);
    }
  });

  test(`${network} fitted and explored cameras survive background layout changes`, async ({ page, request, isMobile }) => {
    if (!isMobile) await page.setViewportSize({ width: 2048, height: 1164 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await setStubMode(request, 'seeded');
    await installDismissedTransientUi(page);
    await page.addInitScript(value => localStorage.setItem('linewatch-default-network-v1', value), network);
    await page.goto('/');
    const stage = page.locator(`[data-system-map=${network}] .map-stage`);
    await expect(stage).toHaveAttribute('data-raster-map-ready', 'true');
    await expect(stage).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));

    for (const explored of [false, true]) {
      await setStubMode(request, 'seeded');
      await page.getByRole('button', { name: 'Center map view', exact: true }).click();
      if (explored) {
        await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
        await page.mouse.move(isMobile ? 190 : 1100, 310);
        await page.mouse.down();
        await page.mouse.move(isMobile ? 240 : 1150, 350, { steps: 8 });
        await page.mouse.up();
      }
      await flushFrames(page);
      const before = await stage.evaluate(el => el.style.transform);
      expect(before).not.toBe('');
      for (let cycle = 0; cycle < 2; cycle++) {
        const hidden = await stage.evaluate(async el => {
          const viewport = el.parentElement!;
          Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
          document.dispatchEvent(new Event('visibilitychange'));
          Object.defineProperty(viewport, 'clientWidth', { configurable: true, value: 40 });
          Object.defineProperty(viewport, 'clientHeight', { configurable: true, value: 40 });
          window.dispatchEvent(new Event('resize'));
          await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
          const hiddenTransform = el.style.transform;
          delete (viewport as unknown as Record<string, unknown>).clientWidth;
          delete (viewport as unknown as Record<string, unknown>).clientHeight;
          delete (document as unknown as Record<string, unknown>).visibilityState;
          document.dispatchEvent(new Event('visibilitychange'));
          await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
          return hiddenTransform;
        });
        expect(hidden).toBe(before);
        await expect.poll(() => stage.evaluate(el => el.style.transform)).toBe(before);
      }
      // A resumed feed can change alerts while the rider leaves the camera idle.
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await setStubMode(request, 'regional-live');
      const refresh = page.waitForResponse(response => response.url().includes(`/api/dashboard?network=${network}`));
      await page.evaluate(() => {
        delete (document as unknown as Record<string, unknown>).visibilityState;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await refresh;
      await flushFrames(page);
      expect(await stage.evaluate(el => el.style.transform)).toBe(before);
    }
  });

  test(`${network} fitted and explored cameras survive a narrow window round trip`, async ({ page, request, isMobile }) => {
    test.skip(isMobile, 'Covers desktop windows that a tiling or minimizing window manager resizes.');
    await page.setViewportSize({ width: 2048, height: 1164 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await setStubMode(request, 'seeded');
    await installDismissedTransientUi(page);
    await page.addInitScript(value => localStorage.setItem('linewatch-default-network-v1', value), network);
    await page.goto('/');
    const stage = page.locator(`[data-system-map=${network}] .map-stage`);
    await expect(stage).toHaveAttribute('data-raster-map-ready', 'true');
    await page.evaluate(() => document.fonts.ready.then(() => undefined));

    for (const explored of [false, true]) {
      await page.getByRole('button', { name: 'Center map view', exact: true }).click();
      if (explored) {
        await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
        await page.mouse.move(1100, 310);
        await page.mouse.down();
        await page.mouse.move(1150, 350, { steps: 8 });
        await page.mouse.up();
      }
      await flushFrames(page);
      const before = await stage.evaluate(el => el.style.transform);
      const widths = explored ? [1600, 1100, 820, 1100, 1600, 2048] : [1600, 1100, 820, 600, 400, 600, 820, 1100, 1600, 2048];
      for (const width of widths) {
        await page.setViewportSize({ width, height: 1164 });
        await flushFrames(page);
      }
      await expect.poll(() => stage.evaluate(el => el.style.transform)).toBe(before);
    }
  });
}
