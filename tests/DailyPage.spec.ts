import { test, expect, dismissCookieConsent } from './fixtures';

async function startPlayback(page: import('@playwright/test').Page) {
  await page.goto('https://daily.bandcamp.com/lists/dead-moon-rising');
  await page.waitForLoadState('networkidle');
  await dismissCookieConsent(page);

  // Bandcamp fronts its pages with a CAPTCHA for fresh automated profiles.
  test.skip(
    await page.getByAltText('CAPTCHA image challenge').isVisible(),
    'Bandcamp served a CAPTCHA instead of the article',
  );

  const player = page.locator('.mplayer.player').first();
  await player.locator('.mpbutton').click();
  await expect(player).toHaveClass(/playing/);
  return player;
}

/** The position of whichever audio element is playing. */
const position = (page: import('@playwright/test').Page) =>
  page.evaluate(
    () =>
      [...document.querySelectorAll('audio')].find((audio) => !audio.paused)
        ?.currentTime ?? -1,
  );

test('spacebar pauses and resumes the player that was started', async ({
  page,
}) => {
  const player = await startPlayback(page);

  await page.keyboard.press('Space');
  await expect(player).toHaveClass(/paused/);

  await page.keyboard.press('Space');
  await expect(player).toHaveClass(/playing/);
});

test('arrow down and up move between the tracks of a release', async ({
  page,
}) => {
  const player = await startPlayback(page);
  const track = player.locator('.mptracktitle');
  const first = await track.innerText();

  await page.keyboard.press('ArrowDown');
  await expect(track).not.toHaveText(first);

  await page.keyboard.press('ArrowUp');
  await expect(track).toHaveText(first);
});

test('arrow right seeks forward', async ({ page }) => {
  await startPlayback(page);
  await expect.poll(() => position(page)).toBeGreaterThan(0);
  const before = await position(page);

  await page.keyboard.press('ArrowRight');
  await expect.poll(() => position(page)).toBeGreaterThan(before + 20);
});

test('shows the BPM next to the time of the playing release', async ({
  page,
}) => {
  test.setTimeout(60000);
  const player = await startPlayback(page);
  await expect(player.locator('.mptime .bpm-display')).toHaveText(/^\d+ BPM$/, {
    timeout: 45000,
  });
});
