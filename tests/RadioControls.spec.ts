import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import {
  FIXTURE_ORIGIN,
  RECORD_CLICKS,
  clicks,
  expectNewTab,
  resetClicks,
  serveFixture,
  waitForShortcuts,
} from './helpers';

// A tracklist row. Like Bandcamp's, it has a play button for narrow and for
// wide windows, a link to the release and a wishlist button.
const row = (n: number, current: number) => `
  <li class="track-list-item${n === current ? ' currently-playing' : ''}" style="height: 400px">
    <button class="play-pause-button play-target" data-id="row-${n}"></button>
    <div class="track-meta">
      <button class="play-pause-button over-image" data-id="row-${n}-wide"></button>
      <a class="meta" href="${FIXTURE_ORIGIN}/album/row-${n}?from=radio_show">Row ${n}</a>
    </div>
    <button class="wishlist-button" data-id="row-${n}-wishlist"></button>
  </li>`;

const tracklist = (current: number) =>
  `<ol class="tracks">${[1, 2, 3, 4, 5].map((n) => row(n, current)).join('')}</ol>`;

// A show is one long stream: no skip buttons, wishlist button or link in the bar.
const bar = (show: number, expandable: boolean) => `
  <div class="player-bar">
    <div class="track"><h3>Show ${show}</h3></div>
    <button class="play-pause-button" aria-label="Pause" tracklistkey="radio:${show}" data-id="bar-toggle"></button>
    <div class="track-progress">
      <input type="range" min="0" max="5400" value="50" style="width: 400px">
    </div>
    ${expandable ? '<button class="expand-button" data-id="expand"></button>' : ''}
  </div>`;

// bandcamp.com/radio: the shows are cards, and the tracklist pops up from the player.
const list = `
  <div id="ArchiveApp">
    <div style="height: 3000px"></div>
    <ul>
      <li class="card-item radio-card">
        <button class="play-pause-button" aria-label="Pause" data-id="card-7"></button>
        <div class="header"><a href="${FIXTURE_ORIGIN}/radio/7?from=bc_radio_page">Show 7</a></div>
      </li>
    </ul>
    <section class="floating-player has-popup has-track">
      <div class="player-dialog">${tracklist(2)}</div>
      ${bar(7, true)}
    </section>
  </div>
  ${RECORD_CLICKS}`;

// bandcamp.com/radio/7: the tracklist is part of the page, and the bar only
// appears once the show has been started.
const show = (player: string, current = 0) => `
  <div id="RadioFranchise">
    <div class="radio-show-view">
      <div class="play-pause-container">
        <button class="play-pause-button" aria-label="Play" data-id="show-play"></button>
      </div>
      <section class="track-list">${tracklist(current)}</section>
    </div>
    <section class="floating-player has-track">${player}</section>
  </div>
  ${RECORD_CLICKS}`;

async function open(page: Page, path: string) {
  await page.goto(FIXTURE_ORIGIN + path);
  await waitForShortcuts(page);
  // The readiness probe is a rewind, so start each test from a clean slate.
  await resetClicks(page);
}

test('a show on the list skips and wishlists through the tracklist', async ({
  context,
  page,
}) => {
  await serveFixture(context, list);
  await open(page, '/radio');

  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('KeyW');
  expect(await clicks(page)).toEqual([
    'bar-toggle',
    'row-3',
    'row-1',
    'row-2-wishlist',
  ]);

  await expectNewTab(
    context,
    () => page.keyboard.press('Enter'),
    `${FIXTURE_ORIGIN}/radio/7`,
  );
});

test('keys keep scrolling the list until a show is loaded', async ({
  context,
  page,
}) => {
  await serveFixture(context, list);
  await open(page, '/radio');
  await page
    .locator('.floating-player')
    .evaluate((player) => player.classList.remove('has-track'));

  await page.keyboard.press('Space');
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(0);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('KeyW');
  expect(await clicks(page)).toEqual([]);
});

test('space starts a show from its page before the player bar exists', async ({
  context,
  page,
}) => {
  await serveFixture(context, show(''));
  await open(page, '/radio/7');

  await page.keyboard.press('Space');
  // Nothing is playing yet, so there is no track to skip from or to open.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('KeyW');
  await page.keyboard.press('Enter');
  expect(await clicks(page)).toEqual(['show-play']);
});

test("a show's page skips, wishlists and opens through its own tracklist", async ({
  context,
  page,
}) => {
  await serveFixture(context, show(bar(7, false), 2));
  await open(page, '/radio/the-series/7');

  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('KeyW');
  expect(await clicks(page)).toEqual(['bar-toggle', 'row-1', 'row-2-wishlist']);

  await page.keyboard.press('ArrowDown');
  expect(await clicks(page)).toContain('row-3');
  await expect(page.locator('[data-id="row-3"]')).toBeInViewport();

  await expectNewTab(
    context,
    () => page.keyboard.press('Enter'),
    `${FIXTURE_ORIGIN}/album/row-2?from=radio_show`,
  );
});

test("another show started from a show's page is driven through the player", async ({
  context,
  page,
}) => {
  // The page keeps its own tracklist, but none of its rows is the playing one.
  const popup = `<div class="player-dialog">${tracklist(4)}</div>`;
  await serveFixture(context, show(popup + bar(8, true)));
  await open(page, '/radio/7');

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('KeyW');
  // The pop-up's rows come after the page's, so check which row 5 was played.
  expect(
    await page.evaluate(() =>
      (window as unknown as { clicks: string[] }).clicks.map(
        (id) =>
          `${id}:${!!document.querySelector(`.floating-player [data-id="${id}"]`)}`,
      ),
    ),
  ).toEqual(['row-5:true', 'row-4-wishlist:true']);

  await expectNewTab(
    context,
    () => page.keyboard.press('Enter'),
    `${FIXTURE_ORIGIN}/radio/8`,
  );
});
