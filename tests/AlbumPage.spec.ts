import type { Page } from '@playwright/test';
import { test, expect, dismissCookieConsent } from './fixtures';
import { setSettings } from './helpers';

const ALBUM = 'https://aimedrec.bandcamp.com/album/aimed-001';

/** Opens the album and starts its first track with the keyboard. */
async function playAlbum(page: Page) {
  await page.goto(ALBUM);
  await page.waitForLoadState('networkidle');
  await dismissCookieConsent(page);
  // Move focus off any interactive element so shortcuts are not ignored.
  await page.locator('h2.trackTitle').click();
  await page.keyboard.press('Space');
  await expect(page.locator('.playbutton.playing')).toBeVisible();
}

test('detects BPM on a real album page', async ({ page }) => {
  test.setTimeout(60000);
  await page.goto('https://aimedrec.bandcamp.com/album/aimed-001');
  await expect(page.locator('.bpm-display')).toHaveText(/\d+ BPM/, {
    timeout: 45000,
  });
});

test('spacebar plays and pauses audio', async ({ page }) => {
  await page.goto('https://rethe.bandcamp.com/album/trust-the-process');
  await page.waitForLoadState('networkidle');
  await dismissCookieConsent(page);
  await page
    .getByRole('heading', { name: 'Trust the Process', exact: true })
    .click();

  await page.keyboard.press('Space');
  await expect(page.locator('.playbutton.playing')).toBeVisible();

  await page.keyboard.press('Space');
  await expect(page.locator('.playbutton:not(.playing)')).toBeVisible();
});

test('detects BPM of a recommendation on a real album page', async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.goto('https://aimedrec.bandcamp.com/album/aimed-001');
  await dismissCookieConsent(page);
  const recommendation = page.locator('.recommended-album').first();
  await recommendation.locator('.play-button').click();
  await expect(
    recommendation.locator('.album-art-container .bpm-display'),
  ).toHaveText(/\d+ BPM/, { timeout: 45000 });
});

test('arrow down and up move between the tracks of an album', async ({
  page,
}) => {
  await playAlbum(page);
  const title = page.locator('.inline_player .title');
  await expect(title).not.toBeEmpty();
  const first = await title.innerText();

  await page.keyboard.press('ArrowDown');
  await expect(title).not.toHaveText(first);

  await page.keyboard.press('ArrowUp');
  await expect(title).toHaveText(first);
});

test('progress bar on the cover follows playback', async ({ page }) => {
  await playAlbum(page);
  const bar = page.locator('#tralbumArt .playback-progress');
  await expect(bar).toBeVisible();
  const width = () =>
    bar
      .locator('.playback-progress-inner')
      .evaluate((inner: HTMLElement) => parseFloat(inner.style.width));
  await expect.poll(width).toBeGreaterThan(0);
  const before = await width();

  await page.keyboard.press('ArrowRight');
  await expect.poll(width).toBeGreaterThan(before + 2);
});

test('player stays at the top of the window, below the menu bar', async ({
  page,
}) => {
  await page.goto(ALBUM);
  await page.waitForLoadState('networkidle');
  await dismissCookieConsent(page);
  const player = page.locator('.inline_player');
  await expect(player).toHaveClass(/sticky/);
  /** Where the player and the menu bar are in the window. */
  const edges = () =>
    page.evaluate(() => ({
      player: Math.round(
        document.querySelector('.inline_player')!.getBoundingClientRect().top,
      ),
      menuBar: Math.round(
        document.querySelector('#menubar-vm')!.getBoundingClientRect().bottom,
      ),
    }));

  const start = (await edges()).player;

  // Bandcamp's cookie dialog can come up late, and it sends the page back to
  // its top; while it closes, the page does not scroll either. So try again
  // until both steps go through.
  await page.mouse.move(600, 400);
  await expect(async () => {
    await dismissCookieConsent(page);
    // Past the player's own place the menu bar is out of sight above the
    // window, and the player holds on to the window's top edge.
    await page.mouse.wheel(0, start + 100);
    await expect
      .poll(async () => (await edges()).player, { timeout: 1000 })
      .toBe(0);

    // Bandcamp slides the menu bar back in on the way up, and the player
    // makes room for it.
    await page.mouse.wheel(0, -100);
    await expect
      .poll(
        async () => {
          const { player: top, menuBar } = await edges();
          return { menuBarShows: menuBar > 0, gap: top - menuBar };
        },
        { timeout: 2000 },
      )
      .toEqual({ menuBarShows: true, gap: 0 });
  }).toPass({ timeout: 20000 });
});

test('volume and mute from the extension reach the album player', async ({
  context,
  page,
}) => {
  await setSettings(context, { volume: 35 });
  await playAlbum(page);
  const volume = () =>
    page.evaluate(
      () =>
        [...document.querySelectorAll('audio')].find((audio) => !audio.paused)
          ?.volume ?? -1,
    );
  await expect.poll(volume).toBe(0.35);

  await setSettings(context, { muted: true });
  await expect.poll(volume).toBe(0);

  await setSettings(context, { muted: false });
  await expect.poll(volume).toBe(0.35);
});
