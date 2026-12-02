import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import {
  FIXTURE_ORIGIN,
  RECORD_CLICKS,
  clicks,
  expectNewTab,
  resetClicks,
  serveFixture,
  setSettings,
  waitForShortcuts,
} from './helpers';

// A release embedded in the article. A player that features a single track
// hides its skip buttons.
const player = (n: number, singleTrack = false) => `
  <div class="player-wrapper" style="height: 900px">
    <div class="mplayer player idle${singleTrack ? ' show-track' : ''}">
      <div class="mpbutton" data-id="p${n}-toggle">Play</div>
      <a class="mptralbum" href="${FIXTURE_ORIGIN}/album/release-${n}">Release ${n}</a>
      <span class="mpcontrols"${singleTrack ? ' style="display: none"' : ''}>
        <span class="prev" data-id="p${n}-prev">Previous</span>
        <span class="next" data-id="p${n}-next">Next</span>
      </span>
      <div class="mptime"><span>00:00</span><span>/</span><span>01:30</span></div>
      <wishlist-button data-id="p${n}-wishlist"></wishlist-button>
    </div>
  </div>`;

// Like Daily, every player gets its own audio element at the end of the page,
// starting one player pauses the others, and paused players stay `.paused`.
const ARTICLE = `
  <article>${player(1, true)}${player(2)}${player(3)}</article>
  ${RECORD_CLICKS}
  <script>
    customElements.define('wishlist-button', class extends HTMLElement {
      connectedCallback() {
        this.attachShadow({ mode: 'open' }).innerHTML = '<button>Wishlist</button>';
      }
    });
    const players = [...document.querySelectorAll('.mplayer.player')];
    const audios = players.map(() => document.body.appendChild(new Audio()));
    players.forEach((player, index) => {
      const audio = audios[index];
      const show = (state) => {
        player.classList.remove('idle', 'playing', 'paused');
        player.classList.add(state);
      };
      audio.addEventListener('play', () => show('playing'));
      audio.addEventListener('pause', () => show('paused'));
      player.querySelector('.mpbutton').addEventListener('click', () => {
        if (!audio.paused) return audio.pause();
        if (!audio.src) audio.src = '/audio-' + index + '.wav';
        audios.forEach((other) => other !== audio && other.pause());
        audio.play();
      });
    });
  </script>`;

const nth = (page: Page, n: number) =>
  page.locator('.mplayer.player').nth(n - 1);

/** Starts a player with the mouse, as a reader would. */
async function start(page: Page, n: number) {
  await page.locator(`[data-id="p${n}-toggle"]`).click();
  await expect(nth(page, n)).toHaveClass(/playing/);
}

async function open(
  context: import('@playwright/test').BrowserContext,
  page: Page,
) {
  await serveFixture(context, ARTICLE);
  await page.goto(`${FIXTURE_ORIGIN}/lists/an-article`);
}

const time = (page: Page, n: number) =>
  page
    .locator('audio')
    .nth(n - 1)
    .evaluate((audio: HTMLAudioElement) => audio.currentTime);

test('keys keep scrolling the article until a player is started', async ({
  context,
  page,
}) => {
  // The volume reaching the page shows that the content script is running.
  await setSettings(context, { volume: 40 });
  await open(context, page);
  await expect
    .poll(() =>
      page
        .locator('audio')
        .first()
        .evaluate((audio: HTMLAudioElement) => audio.volume),
    )
    .toBeCloseTo(0.4);

  await page.keyboard.press('Space');
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(0);
  await page.keyboard.press('KeyW');
  await page.keyboard.press('ArrowDown');
  expect(await clicks(page)).toEqual([]);
});

test('shortcuts drive the player that played last, also while paused', async ({
  context,
  page,
}) => {
  await open(context, page);
  await start(page, 1);
  await start(page, 2);
  await waitForShortcuts(page);
  await resetClicks(page);

  // Both players are paused after this; the second is the one in use.
  await page.keyboard.press('Space');
  await expect(nth(page, 2)).toHaveClass(/paused/);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('KeyW');
  expect(await clicks(page)).toEqual([
    'p2-toggle',
    'p2-next',
    'p2-prev',
    'p2-wishlist',
  ]);

  await expectNewTab(
    context,
    () => page.keyboard.press('Enter'),
    `${FIXTURE_ORIGIN}/album/release-2`,
  );

  await page.keyboard.press('Space');
  await expect(nth(page, 2)).toHaveClass(/playing/);
  await expect.poll(() => time(page, 2)).toBeGreaterThan(0);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => time(page, 2)).toBeGreaterThan(25);
  expect(await time(page, 1)).toBeLessThan(25);
});

test('skipping past the ends of a release moves between the players', async ({
  context,
  page,
}) => {
  await open(context, page);
  await start(page, 2);
  await waitForShortcuts(page);
  await resetClicks(page);
  await page
    .locator('.prev, .next')
    .evaluateAll((buttons) =>
      buttons.forEach((button) => button.classList.add('disabled')),
    );

  await page.keyboard.press('ArrowDown');
  await expect(nth(page, 3)).toHaveClass(/playing/);
  await expect(nth(page, 3)).toBeInViewport();

  await page.keyboard.press('ArrowUp');
  await expect(nth(page, 2)).toHaveClass(/playing/);
  await page.keyboard.press('ArrowUp');
  await expect(nth(page, 1)).toHaveClass(/playing/);
  await expect(nth(page, 1)).toBeInViewport();
  expect(await clicks(page)).toEqual(['p3-toggle', 'p2-toggle', 'p1-toggle']);

  // The first player features one track, so it has no skip buttons to use,
  // and there is no player before it.
  await page
    .locator('.prev, .next')
    .evaluateAll((buttons) =>
      buttons.forEach((button) => button.classList.remove('disabled')),
    );
  await resetClicks(page);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowDown');
  await expect(nth(page, 2)).toHaveClass(/playing/);
  expect(await clicks(page)).toEqual(['p2-toggle']);
});
