import type { Page } from '@playwright/test';
import {
  test,
  expect,
  dismissCookieConsent,
  type ExtensionPage,
} from './fixtures';
import { setSettings, type ExtensionGlobal } from './helpers';

// The wishlist of the fan these tests visit has several items; the collection
// has one.
const WISHLIST = 'https://bandcamp.com/amp-for-bandcamp/wishlist';
const ITEMS = '#wishlist-items .collection-item-container';

async function openWishlist(page: Page) {
  await page.goto(WISHLIST);
  await page.waitForLoadState('networkidle');
  await dismissCookieConsent(page);
  // Shortcuts intentionally ignore keyboard events from Bandcamp's menu bar.
  await page
    .getByRole('heading', { name: 'amp-for-bandcamp', exact: true })
    .click();
}

const audio = (page: Page) =>
  page.locator('audio').evaluate((element: HTMLAudioElement) => ({
    paused: element.paused,
    currentTime: element.currentTime,
    volume: element.volume,
  }));

test('spacebar plays and pauses audio', async ({ page }) => {
  await page.goto('https://bandcamp.com/amp-for-bandcamp');
  await page.waitForLoadState('networkidle');

  await dismissCookieConsent(page);
  // Shortcuts intentionally ignore keyboard events from Bandcamp's menu bar.
  await page
    .getByRole('heading', { name: 'amp-for-bandcamp', exact: true })
    .click();

  await page.keyboard.press('Space');
  await expect(page.locator('.playpause .pause')).toBeVisible();
  await expect
    .poll(() =>
      page.locator('audio').evaluate((audio: HTMLAudioElement) => audio.paused),
    )
    .toBe(false);
  await expect(page.locator('.carousel-player .bpm-display')).toHaveText(
    /^\d+ BPM$/,
    { timeout: 30000 },
  );

  await page.keyboard.press('Space');
  await expect(page.locator('.playpause .play')).toBeVisible();
  await expect
    .poll(() =>
      page.locator('audio').evaluate((audio: HTMLAudioElement) => audio.paused),
    )
    .toBe(true);
});

test('arrow keys move between wishlist items and seek', async ({ page }) => {
  await openWishlist(page);
  const items = page.locator(ITEMS);

  await page.keyboard.press('Space');
  await expect(items.nth(0)).toHaveClass(/playing/);

  await page.keyboard.press('ArrowDown');
  await expect(items.nth(1)).toHaveClass(/playing/);

  await page.keyboard.press('ArrowUp');
  await expect(items.nth(0)).toHaveClass(/playing/);

  await expect.poll(async () => (await audio(page)).currentTime).not.toBe(0);
  const before = (await audio(page)).currentTime;
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(async () => (await audio(page)).currentTime)
    .toBeGreaterThan(before + 20);
});

test("the player's own volume slider follows the extension", async ({
  context,
  extension,
  page,
}) => {
  await setSettings(context, { volume: 35 });
  await openWishlist(page);
  await page.keyboard.press('Space');
  await expect(page.locator(ITEMS).nth(0)).toHaveClass(/playing/);
  const volume = async () => (await audio(page)).volume;
  const bar = () =>
    page
      .locator('.carousel-player .vol-amt')
      .evaluate((amount: HTMLElement) =>
        Math.round(parseFloat(amount.style.width)),
      );
  await expect.poll(bar).toBe(35);
  await expect.poll(volume).toBe(0.35);

  await setSettings(context, { muted: true });
  await expect.poll(bar).toBe(0);
  await expect.poll(volume).toBe(0);
  await setSettings(context, { muted: false });
  await expect.poll(bar).toBe(35);
  await expect.poll(volume).toBe(0.35);

  // The visitor moving the page's slider updates the extension's volume.
  const slider = page.locator('.carousel-player .vol-slider');
  const { width, height } = (await slider.boundingBox())!;
  await slider.click({ position: { x: width * 0.8, y: height / 2 } });
  const popup = await extension.openPopup();
  const stored = (extensionPage: ExtensionPage) =>
    extensionPage.evaluate(
      async () =>
        (
          await (
            globalThis as unknown as ExtensionGlobal
          ).chrome.storage.sync.get('volume')
        ).volume as number,
    );
  await expect.poll(() => stored(popup)).toBeGreaterThan(75);
  expect(await stored(popup)).toBeLessThan(85);
});
