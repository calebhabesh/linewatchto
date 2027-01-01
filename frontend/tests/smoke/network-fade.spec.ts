import { expect, test, type Page } from '@playwright/test';
import { installDismissedTransientUi, setStubMode } from './test-support';

type MapFadeSample = { target: string; duration: number; started: number; network: string | undefined; keyframes: Keyframe[] };
declare global { interface Window {
  __linewatchMapFadeProbe?: MapFadeSample[];
} }

const previewUrl = '/?previewTime=2026-08-14T16:00:00.000Z';
const activeDiagram = (page: Page, network: string) => page.locator(`.network-diagram-layer[data-network-map-layer="${network}"]:not([data-preparing])`);
const networkButton = (page: Page, mobile: boolean, network: string) => page.locator(mobile
  ? `.mobile-map-network-switch .network-btn-${network}`
  : `.desktop-map-control-network-group .network-btn-${network}:visible, .network-diagram-layer:not([data-preparing]) .map-control-rail .network-btn-${network}:visible`).first();

async function settled(page: Page, network: string) {
  await expect(page.locator('.linewatch-shell')).toHaveAttribute('data-network', network);
  await expect(page.locator('.network-map-transition-surface')).not.toHaveAttribute('data-map-surface-transition');
  await expect(page.locator('.linewatch-shell')).not.toHaveAttribute('data-network-switch-target');
}

test.describe('network switching resilience', () => {
  test.use({ serviceWorkers: 'block' });
  test.beforeEach(async ({ page, request, isMobile }) => {
    await setStubMode(request, 'seeded');
    await installDismissedTransientUi(page);
    await page.setViewportSize(isMobile ? { width: 360, height: 780 } : { width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.addInitScript(() => {
      localStorage.setItem('linewatch-map-view-v1', 'diagram');
      window.__linewatchMapFadeProbe = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (keyframes, options) {
        if (this.closest('.network-map-transition-surface') && Array.isArray(keyframes)
          && keyframes.some(frame => frame.opacity !== undefined)) {
          window.__linewatchMapFadeProbe!.push({ target: this.classList.contains('map-stage') ? 'artwork' : 'other',
            duration: typeof options === 'number' ? options : Number(options?.duration),
            started: performance.now(),
            network: this.closest<HTMLElement>('[data-network-map-layer]')?.dataset.networkMapLayer,
            keyframes });
        }
        return animate.call(this, keyframes, options);
      };
    });
  });

  test('a slow destination retains the current artwork, controls and labels, and a later tap cancels the switch', async ({ page, isMobile }) => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route(/\/regional-rail-map\.svg/, async route => { await gate; await route.continue(); });
    try {
      await page.goto(previewUrl);
      await expect(page.locator('[data-system-map=ttc] .map-stage')).toHaveAttribute('data-raster-map-ready', 'true');
      await networkButton(page, isMobile, 'regional').click();
      await expect(page.locator('.linewatch-shell')).toHaveAttribute('data-network-switch-target', 'regional');
      await expect(page.locator('.network-switch-notice')).toHaveCount(0);
      await expect(page.locator('.linewatch-shell')).toHaveAttribute('data-network', 'ttc');
      await expect(activeDiagram(page, 'ttc')).toBeVisible();
      expect(await page.locator('[data-system-map=ttc] .map-stage').evaluate(element => getComputedStyle(element).opacity)).toBe('1');
      await expect(page.locator('.network-selector:visible').first()).toHaveAttribute('data-network', 'regional');
      await networkButton(page, isMobile, 'ttc').click();
      await settled(page, 'ttc');
      release();
      if (!isMobile) await expect(page.locator('[data-system-map=regional] .map-stage')).toHaveAttribute('data-raster-map-ready', 'true');
      await expect(page.locator('.linewatch-shell')).toHaveAttribute('data-network', 'ttc');
      await networkButton(page, isMobile, 'regional').click();
      await settled(page, 'regional');
    } finally { release(); }
  });

  test('failed destination loading retains the map and can be retried', async ({ page, isMobile }) => {
    let fail = true;
    await page.route(/\/regional-rail-map\.svg/, route => fail
      ? route.fulfill({ status: 503, body: 'unavailable' }) : route.continue());
    await page.goto(previewUrl);
    await expect(page.locator('[data-system-map=ttc] .map-stage')).toHaveAttribute('data-raster-map-ready', 'true');
    await networkButton(page, isMobile, 'regional').click();
    const retry = page.locator('.network-switch-notice').getByRole('button', { name: 'Retry' });
    await expect(retry).toBeVisible();
    await expect(page.locator('.linewatch-shell')).toHaveAttribute('data-network', 'ttc');
    await expect(activeDiagram(page, 'ttc')).toBeVisible();
    fail = false;
    await retry.click();
    await settled(page, 'regional');
  });

  test('reduced motion switches a ready map without fades', async ({ page, isMobile }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(previewUrl);
    await expect(page.locator('[data-system-map=ttc] .map-stage')).toHaveAttribute('data-raster-map-ready', 'true');
    await networkButton(page, isMobile, 'regional').click();
    await settled(page, 'regional');
    expect(await page.evaluate(() => window.__linewatchMapFadeProbe ?? [])).toEqual([]);
  });

  test('geographic switching keeps one base canvas and camera while replacing only network layers', async ({ page, isMobile }) => {
    await page.addInitScript(() => localStorage.setItem('linewatch-map-view-v1', 'geographic'));
    // A deterministic fixture basemap isolates transit lifecycle from provider/tile latency.
    await page.route('https://tiles.openfreemap.org/styles/*', route => route.fulfill({ json: {
      version: 8, sources: {}, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      layers: [{ id: 'fixture-base', type: 'background', paint: { 'background-color': '#e5edf0' } }],
    } }));
    await page.route('https://tiles.openfreemap.org/fonts/**', route => route.fulfill({ body: Buffer.alloc(0), contentType: 'application/x-protobuf' }));
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error' && /opacity|expression|layer|global-state/i.test(message.text())) errors.push(message.text()); });
    await page.goto(previewUrl);
    const geographic = page.locator('.geographic-network-map');
    await expect(geographic).toHaveAttribute('data-status', 'ready');
    const canvas = await geographic.locator('canvas').elementHandle();
    const initial = await page.evaluate(() => ({ constructors: window.__linewatchGeographicMapLifecycle!.constructors,
      camera: window.__linewatchGeographicMapLifecycle!.getCamera() }));
    for (const network of ['regional', 'ttc', 'regional']) {
      await networkButton(page, isMobile, network).click();
      await settled(page, network);
      expect(await canvas!.evaluate(element => element.isConnected && getComputedStyle(element).opacity === '1')).toBe(true);
      const current = await page.evaluate(() => ({ constructors: window.__linewatchGeographicMapLifecycle!.constructors,
        removals: window.__linewatchGeographicMapLifecycle!.removals, styleReplacements: window.__linewatchGeographicMapLifecycle!.styleReplacements,
        camera: window.__linewatchGeographicMapLifecycle!.getCamera() }));
      expect(current.constructors).toBe(initial.constructors);
      expect(current.removals).toBe(0);
      expect(current.styleReplacements).toBe(0);
      expect(current.camera).toEqual(initial.camera);
      await expect(geographic).toHaveAttribute('data-network', network);
      await expect(geographic.locator('.maplibregl-ctrl-attrib')).toContainText(network === 'regional' ? 'Metrolinx' : 'City of Toronto');
    }
    expect(errors).toEqual([]);
  });
});
