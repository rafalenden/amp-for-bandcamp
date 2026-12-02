import { test, expect, dismissCookieConsent } from './fixtures';

const BAR = '.floating-player .player-bar';
const PLAYING = `${BAR} .play-pause-button[aria-label="Pause"]`;
const PAUSED = `${BAR} .play-pause-button[aria-label="Play"]`;
const SLIDER = `${BAR} .track-progress input[type="range"]`;
const ROWS = '.radio-show-view .track-list-item';

async function openRadio(page: import('@playwright/test').Page, path = '') {
  await page.goto(`https://bandcamp.com/radio${path}`);
  await page.waitForLoadState('networkidle');
  await dismissCookieConsent(page);

  // Bandcamp fronts its pages with a CAPTCHA for fresh automated profiles.
  test.skip(
    await page.getByAltText('CAPTCHA image challenge').isVisible(),
    'Bandcamp served a CAPTCHA instead of Bandcamp Radio',
  );
}

test('spacebar starts, pauses and resumes a show on its page', async ({
  page,
}) => {
  await openRadio(page, '/1');

  await page.keyboard.press('Space');
  await expect(page.locator(PLAYING)).toBeVisible();

  await page.keyboard.press('Space');
  await expect(page.locator(PAUSED)).toBeVisible();

  await page.keyboard.press('Space');
  await expect(page.locator(PLAYING)).toBeVisible();
});

test("arrow down and up move through a show's tracklist", async ({ page }) => {
  await openRadio(page, '/1');
  await page.keyboard.press('Space');
  const rows = page.locator(ROWS);
  await expect(rows.nth(0)).toHaveClass(/currently-playing/);

  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1)).toHaveClass(/currently-playing/);

  await page.keyboard.press('ArrowUp');
  await expect(rows.nth(0)).toHaveClass(/currently-playing/);
});

test('arrow right seeks forward in a show started from the list', async ({
  page,
}) => {
  await openRadio(page);
  await page
    .locator('.card-item .header-action .play-pause-button')
    .first()
    .click();
  await expect(page.locator(PLAYING)).toBeVisible();
  // Move focus off any interactive element so shortcuts are not ignored.
  await page.locator('body').click({ position: { x: 1, y: 1 } });

  const slider = page.locator(SLIDER);
  const before = Number(await slider.inputValue());
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(async () => Number(await slider.inputValue()))
    .toBeGreaterThan(before + 20);
});
