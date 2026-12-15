import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import {
  FIXTURE_ORIGIN,
  RECORD_CLICKS,
  audioState,
  clicks,
  expectNewTab,
  playAudio,
  resetClicks,
  serveFixture,
  setSettings,
  waitForAudio,
  waitForShortcuts,
} from './helpers';

const recommended = [1, 2, 3]
  .map(
    (n) => `<div class="recommended-album">
      <a class="play-button" data-id="rec-${n}">Play</a>
      <a class="album-link" href="${FIXTURE_ORIGIN}/album/rec-${n}">Rec ${n}</a>
      <img alt="Rec ${n} art">
    </div>`,
  )
  .join('');

// Mirrors the parts of Bandcamp's album markup that the extension reads.
const ALBUM = `
  <style id="custom-design-rules-style" data-design='{"body_color":"112233"}'></style>
  <div class="inline_player">
    <a class="playbutton" data-id="play">Play</a>
    <a class="prevbutton" data-id="prev">Prev</a>
    <a class="nextbutton" data-id="next">Next</a>
    <span class="time">0:00</span>
  </div>
  <div id="tralbumArt"><a><img alt="Album art"></a></div>
  <h4 class="wishlist"><span id="wishlist-msg" data-id="wishlist">Wishlist</span></h4>
  <table id="track_table"><tbody>
    <tr class="current_track"><td class="play_status" data-id="track-1"></td><td class="track-number-col">1</td></tr>
    <tr><td class="play_status" data-id="track-2"></td><td class="track-number-col">2</td></tr>
  </tbody></table>
  <div class="recommendations-content">${recommended}</div>
  ${RECORD_CLICKS}`;

const WITH_AUDIO = `${ALBUM}<audio preload="auto" src="/audio.wav"></audio>`;

async function openAlbum(page: Page) {
  await page.goto(`${FIXTURE_ORIGIN}/album/test`);
  await waitForShortcuts(page);
}

async function setCurrentTrack(page: Page, number: number) {
  await page.locator('#track_table tr').evaluateAll((rows, current) => {
    rows.forEach((row, index) =>
      row.classList.toggle('current_track', index + 1 === current),
    );
  }, number);
}

/** Marks a recommended album as the one Bandcamp is playing. */
async function playRecommended(page: Page, number: number) {
  await page
    .locator('.recommended-album .play-button')
    .evaluateAll(
      (buttons, current) =>
        buttons.forEach((button, index) =>
          button.classList.toggle('playing', index + 1 === current),
        ),
      number,
    );
}

/**
 * Starts the current track again, as Bandcamp does when it switches tracks.
 * The `pause` and `play` events reach the extension straight away, instead
 * of waiting for the next `timeupdate`, which a busy machine can hold back
 * for seconds.
 */
async function restartPlayback(page: Page) {
  await page.locator('audio').evaluate(async (audio: HTMLAudioElement) => {
    audio.pause();
    await audio.play();
  });
}

test('arrow keys and W use the album player controls', async ({
  context,
  page,
}) => {
  await serveFixture(context, ALBUM);
  await openAlbum(page);

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('KeyW');
  expect(await clicks(page)).toEqual(['next', 'prev', 'wishlist']);

  await page.locator('h4').evaluate((heading) => {
    heading.setAttribute('class', 'wishlisted');
    heading.innerHTML =
      '<span id="wishlisted-msg" data-id="unwishlist">In wishlist</span>';
  });
  await resetClicks(page);
  await page.keyboard.press('KeyW');
  expect(await clicks(page)).toEqual(['unwishlist']);
});

test('space clicks the play button before audio is ready', async ({
  context,
  page,
}) => {
  await serveFixture(context, ALBUM);
  await openAlbum(page);

  await page.keyboard.press('Space');
  expect(await clicks(page)).toEqual(['play']);
});

test('moves from the last album track to the recommendations and back', async ({
  context,
  page,
}) => {
  await serveFixture(context, ALBUM);
  await openAlbum(page);
  await setCurrentTrack(page, 2);

  await page.keyboard.press('ArrowDown');
  expect(await clicks(page)).toEqual(['rec-1']);

  await playRecommended(page, 1);
  await resetClicks(page);
  await page.keyboard.press('ArrowUp');
  expect(await clicks(page)).toEqual(['track-2']);
});

test('navigates, wishlists and opens recommended tracks', async ({
  context,
  page,
}) => {
  await serveFixture(context, ALBUM);
  await openAlbum(page);
  await playRecommended(page, 2);

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  expect(await clicks(page)).toEqual(['rec-3', 'rec-1']);

  // Wishlisting a recommendation opens its page, where Bandcamp offers the button.
  await expectNewTab(
    context,
    () => page.keyboard.press('KeyW'),
    `${FIXTURE_ORIGIN}/album/rec-2`,
  );
  await expectNewTab(
    context,
    () => page.keyboard.press('Enter'),
    `${FIXTURE_ORIGIN}/album/rec-2`,
  );
});

test('enter does not open a tab for album tracks', async ({
  context,
  page,
}) => {
  await serveFixture(context, ALBUM);
  await openAlbum(page);
  const pages = context.pages().length;

  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  expect(context.pages()).toHaveLength(pages);
});

test('sticky player uses the album theme colour on a page without a background', async ({
  context,
  page,
}) => {
  await serveFixture(context, ALBUM);
  await page.goto(`${FIXTURE_ORIGIN}/album/test`);

  const player = page.locator('.inline_player');
  await expect(player).toHaveClass(/sticky/);
  await expect(player).toHaveCSS('background-color', 'rgb(17, 34, 51)');
  await expect(player).toHaveCSS('position', 'sticky');
});

test('sticky player has the background the page is shown in', async ({
  context,
  page,
}) => {
  // Bandcamp gives the album theme's colour to an element around the page.
  await serveFixture(
    context,
    `<style>#pgBd { background: #fff; }</style>
    <div id="pgBd"><div id="trackInfo">${ALBUM}</div></div>`,
  );
  await page.goto(`${FIXTURE_ORIGIN}/album/test`);
  const player = page.locator('.inline_player');
  await expect(player).toHaveClass(/sticky/);
  await expect(player).toHaveCSS('background-color', 'rgb(255, 255, 255)');

  // A dark mode restyles the page, and the player with it.
  await page.addStyleTag({ content: '#pgBd { background: #1c1b33; }' });
  await expect(player).toHaveCSS('background-color', 'rgb(28, 27, 51)');

  await setSettings(context, { stickyPlayer: false });
  await expect(player).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(page.locator('.amp-page-background')).toHaveCount(0);
});

// Bandcamp has two menu bars and shows a visitor one of them. Both scroll away
// with the page, hide above the window on the way down, and slide back in,
// fixed to the window, on the way up. They differ in everything else.
const MENUBAR_PAGE = `
  <style>
    body { margin: 0; }
    .inline_player { position: relative; margin-top: 300px; height: 50px; }
    #trackInfoInner { height: 3000px; }
  </style>
  <div id="trackInfoInner">${ALBUM}</div>`;
const MENUBARS = [
  {
    name: 'older',
    html: `
      <style>
        #menubar-wrapper { position: relative; z-index: 200; height: 53px; }
        #menubar-vm {
          position: absolute; top: 0; width: 100%; height: 53px;
          background: #fff; transition: top .25s ease-out;
        }
        #menubar-vm.hide { top: -106px; }
        #menubar-vm.fixed { position: fixed; }
      </style>
      <div id="menubar-wrapper"><div id="menubar-vm" data-bar></div></div>`,
    height: 53,
    away: 'hide',
    shown: 'fixed',
    hidden: 'fixed hide',
  },
  {
    name: 'newer',
    // In a shadow root, as Bandcamp's own component has it.
    html: `
      <style>menu-bar { display: block; height: 60px; }</style>
      <menu-bar></menu-bar>
      <script>
        document.querySelector('menu-bar').attachShadow({ mode: 'open' })
          .innerHTML = \`
            <style>
              .menu-bar {
                position: relative; height: 60px; z-index: 420;
                background: #fff;
              }
              .fixed-show, .fixed-hide { position: fixed; inset: 0 0 auto; }
              .animate-position { transition: top .2s ease-out; }
              .fixed-hide { top: -60px; }
            </style>
            <header class="menu-bar" data-bar></header>\`;
      </script>`,
    height: 60,
    away: 'menu-bar fixed-hide animate-position',
    shown: 'menu-bar fixed-show animate-position',
    hidden: 'menu-bar fixed-hide animate-position',
  },
];

for (const menubar of MENUBARS) {
  test(`sticky player keeps to the top of the window, below the ${menubar.name} menu bar`, async ({
    context,
    page,
  }) => {
    await serveFixture(context, menubar.html + MENUBAR_PAGE);
    await page.goto(`${FIXTURE_ORIGIN}/album/test`);
    const player = page.locator('.inline_player');
    // Playwright's locators see into the shadow root.
    const bar = page.locator('[data-bar]');
    const top = async () => (await player.boundingBox())!.y;
    const edge = async () => {
      const box = (await bar.boundingBox())!;
      return box.y + box.height;
    };
    const setMenubar = (className: string) =>
      bar.evaluate((element, name) => {
        element.setAttribute('class', name);
      }, className);
    await expect(player).toHaveClass(/sticky/);
    const start = await top();
    expect(start).toBe(menubar.height + 300);

    // On the way down the bar is gone, and nothing is left above the player.
    await setMenubar(menubar.away);
    await page.evaluate(() => scrollTo(0, 1000));
    await expect.poll(top).toBe(0);
    await expect.poll(edge).toBeLessThanOrEqual(0);
    await page.waitForTimeout(300);

    // On the way up the bar slides in, and the player with its lower edge.
    // Each frame has the bar's lower edge and the top of the player, as they
    // are drawn.
    const slideIn = () =>
      bar.evaluate(
        (element, name) =>
          new Promise<[number, number][]>((resolve) => {
            const pinned = document.querySelector('.inline_player')!;
            const seen: [number, number][] = [];
            const sample = () => {
              setTimeout(() => {
                seen.push([
                  Math.max(0, element.getBoundingClientRect().bottom),
                  pinned.getBoundingClientRect().top,
                ]);
                if (seen.length < 40) requestAnimationFrame(sample);
                else resolve(seen);
              });
            };
            element.setAttribute('class', name);
            requestAnimationFrame(sample);
          }),
        menubar.shown,
      );
    // A busy machine can stall for longer than the slide takes and draw the
    // bar only before and after it, so the bar slides in again until a frame
    // has caught it part of the way.
    let frames: [number, number][] = [];
    const partWay = () =>
      frames.some(([barEdge]) => barEdge > 0 && barEdge < menubar.height);
    for (let attempt = 0; attempt < 5 && !partWay(); attempt++) {
      if (attempt) {
        await setMenubar(menubar.hidden);
        await expect.poll(top).toBe(0);
        await page.waitForTimeout(300);
      }
      frames = await slideIn();
      for (const [barEdge, playerTop] of frames) {
        expect(Math.abs(playerTop - barEdge)).toBeLessThanOrEqual(1);
      }
    }
    expect(
      partWay(),
      `no frame part of the way: ${JSON.stringify(frames)}`,
    ).toBe(true);
    expect(await top()).toBe(menubar.height);
    // The bar's menus open over the player.
    expect(
      await page.evaluate(
        (y) =>
          !!document.elementFromPoint(100, y)?.closest('#menubar-vm, menu-bar'),
        menubar.height - 1,
      ),
    ).toBe(true);

    await setMenubar(menubar.hidden);
    await expect.poll(top).toBe(0);

    // Unpinned, the player scrolls away with the page whatever the bar does.
    await setSettings(context, { stickyPlayer: false });
    await expect(player).not.toHaveClass(/sticky/);
    await setMenubar(menubar.shown);
    await page.waitForTimeout(400);
    expect(await top()).toBe(start - 1000);
  });
}

// A long album, whose player steps through the tracks as Bandcamp's does.
const LONG_ALBUM = `
  <style>
    body { margin: 0; }
    .inline_player { height: 50px; background: #fff; }
    #track_table { border-spacing: 0; }
    #track_table td { height: 200px; padding: 0; }
  </style>
  <div class="inline_player">
    <a class="prevbutton">Prev</a>
    <a class="nextbutton">Next</a>
  </div>
  <table id="track_table"><tbody>
    ${Array.from(
      { length: 12 },
      (_, index) =>
        `<tr${index ? '' : ' class="current_track"'}><td class="track-number-col">${index + 1}</td></tr>`,
    ).join('')}
  </tbody></table>
  <script>
    window.step = (by) => {
      const rows = [...document.querySelectorAll('#track_table tr')];
      const current = rows.findIndex((row) =>
        row.classList.contains('current_track'),
      );
      if (!rows[current + by]) return;
      rows[current].classList.remove('current_track');
      rows[current + by].classList.add('current_track');
    };
    document.querySelector('.nextbutton').onclick = () => step(1);
    document.querySelector('.prevbutton').onclick = () => step(-1);
  </script>`;

test('stepping to a track that is out of view scrolls to it', async ({
  context,
  page,
}) => {
  const menubar = MENUBARS[0]!;
  await serveFixture(context, menubar.html + LONG_ALBUM);
  await openAlbum(page);
  const player = page.locator('.inline_player');
  await expect(player).toHaveClass(/sticky/);
  const scrollY = () => page.evaluate(() => window.scrollY);
  // How far the current track is from the part of the window left free by
  // the pinned player: 0 when all of it shows.
  const hidden = () =>
    page.evaluate(() => {
      const row = document
        .querySelector('#track_table tr.current_track')!
        .getBoundingClientRect();
      const top = document
        .querySelector('.inline_player')!
        .getBoundingClientRect().bottom;
      return Math.max(0, top - row.top, row.bottom - innerHeight);
    });
  const setMenubar = (className: string) =>
    page.locator('#menubar-vm').evaluate((bar, name) => {
      bar.setAttribute('class', name);
    }, className);

  const current = page.locator('tr.current_track');
  const barHeight = menubar.height;
  const playerHeight = 50;
  const rowHeight = 200;
  const margin = 24;
  // Where a track's row starts in the page.
  const rowTop = (track: number) =>
    barHeight + playerHeight + (track - 1) * rowHeight;
  // The page scrolled just far enough to show all of a track at the bottom.
  const atBottom = (track: number) =>
    rowTop(track) + rowHeight + margin - page.viewportSize()!.height;

  // The second and third tracks already show: the page stays where it is.
  for (const track of ['2', '3']) {
    await page.keyboard.press('ArrowDown');
    await expect(current).toHaveText(track);
  }
  await page.waitForTimeout(500);
  expect(await scrollY()).toBe(0);

  // The fourth and fifth reach below the window: the page scrolls no further
  // than it takes to show them.
  for (const track of [4, 5]) {
    await page.keyboard.press('ArrowDown');
    await expect(current).toHaveText(String(track));
    await expect.poll(scrollY).toBeCloseTo(atBottom(track), -1);
    expect(await hidden()).toBe(0);
  }

  // Back from the fifth, the fourth is partly under the pinned player. The
  // page scrolls up to show it, with room for the menu bar that scrolling up
  // brings back above the player.
  await page.evaluate((y) => scrollTo(0, y), rowTop(4) + rowHeight / 2);
  // The bar is fixed above the window, once it has slid out of it.
  await setMenubar(menubar.hidden);
  await page.waitForTimeout(400);
  await expect.poll(async () => (await player.boundingBox())!.y).toBe(0);
  await page.locator('.prevbutton').click();
  await expect(current).toHaveText('4');
  await expect
    .poll(scrollY)
    .toBeCloseTo(rowTop(4) - barHeight - playerHeight - margin, -1);
  expect(await hidden()).toBe(0);
  await setMenubar(menubar.shown);
  await expect
    .poll(async () => (await player.boundingBox())!.y)
    .toBe(barHeight);
  expect(await hidden()).toBe(0);

  // A track that follows on its own leaves the page where it is.
  await page.evaluate(() => {
    scrollTo(0, 0);
    for (let i = 0; i < 6; i++) {
      (window as unknown as { step(by: number): void }).step(1);
    }
  });
  await expect(current).toHaveText('10');
  await page.waitForTimeout(500);
  expect(await scrollY()).toBe(0);
});

test('sticky player and progress bar can be disabled before loading', async ({
  context,
  page,
}) => {
  await setSettings(context, { stickyPlayer: false, showProgressBar: false });
  await serveFixture(context, WITH_AUDIO);
  await openAlbum(page);
  await waitForAudio(page);
  await playAudio(page);
  // Progress updates during playback must not create the bar. The events are
  // fired here because the media clock can stall on a busy machine.
  await page.locator('audio').evaluate((audio: HTMLAudioElement) => {
    for (let i = 0; i < 4; i++) audio.dispatchEvent(new Event('timeupdate'));
  });

  await expect(page.locator('.inline_player')).not.toHaveClass(/sticky/);
  await expect(page.locator('.playback-progress')).toHaveCount(0);
});

test('progress bar follows the playing recommendation', async ({
  context,
  page,
}) => {
  await serveFixture(context, WITH_AUDIO);
  await openAlbum(page);
  await waitForAudio(page);
  await playRecommended(page, 2);
  await playAudio(page, 45);

  const bar = page
    .locator('.recommended-album')
    .nth(1)
    .locator('.album-art-progress');
  await expect(bar).toBeVisible();
  // Inserted right after the artwork.
  await expect(
    page
      .locator('.recommended-album')
      .nth(1)
      .locator('img + .playback-progress'),
  ).toHaveCount(1);
  await expect
    .poll(() =>
      bar
        .locator('.playback-progress-inner')
        .evaluate((inner) => parseFloat(inner.style.width)),
    )
    .toBeGreaterThanOrEqual(50);

  await playRecommended(page, 0);
  await restartPlayback(page);
  await expect(page.locator('#tralbumArt .album-art-progress')).toBeVisible();
  await expect(page.locator('.playback-progress')).toHaveCount(1);
});

test('progress bar stays hidden after disabling it during playback', async ({
  context,
  page,
}) => {
  await serveFixture(context, WITH_AUDIO);
  await openAlbum(page);
  await waitForAudio(page);
  await playAudio(page, 10);
  await expect(page.locator('#tralbumArt .playback-progress')).toBeVisible();

  await setSettings(context, { showProgressBar: false });
  // The change reaches the content script asynchronously; wait for it, then
  // check that later progress updates do not bring the bar back. The events
  // are fired here because the media clock can stall on a busy machine.
  await expect(page.locator('.playback-progress')).toBeHidden();
  await page.locator('audio').evaluate((audio: HTMLAudioElement) => {
    for (let i = 0; i < 4; i++) audio.dispatchEvent(new Event('timeupdate'));
  });
  expect(await page.locator('.playback-progress').isVisible()).toBe(false);
  expect((await audioState(page)).paused).toBe(false);

  await setSettings(context, { showProgressBar: true });
  await expect(page.locator('#tralbumArt .playback-progress')).toBeVisible();
  await expect(page.locator('.playback-progress')).toHaveCount(1);
});

test('progress bar hides when the track ends', async ({
  context,
  page,
  browserName,
}) => {
  await serveFixture(context, WITH_AUDIO);
  await openAlbum(page);
  await waitForAudio(page);
  await playAudio(page, 0);
  await expect(page.locator('#tralbumArt .playback-progress')).toBeVisible();

  // Seeking to the very end ends the track at once, without waiting on the
  // media clock, which a busy machine can hold back for seconds. Firefox
  // never finishes a seek to the exact end, so there the track plays out its
  // last moments.
  const fromEnd = browserName === 'firefox' ? 0.2 : 0;
  await page.locator('audio').evaluate((audio: HTMLAudioElement, offset) => {
    audio.currentTime = audio.duration - offset;
  }, fromEnd);
  await expect
    .poll(async () => (await audioState(page)).paused, { timeout: 15_000 })
    .toBe(true);
  await expect(page.locator('.playback-progress')).toBeHidden();
});

test.describe('auto-play next', () => {
  // Slow playback keeps the last second of the track open across the 700 ms check.
  const playEnding = (page: Page) =>
    page
      .locator('audio')
      .evaluate((audio: HTMLAudioElement) => audio.duration - 0.95)
      .then((time) => playAudio(page, time, 0.25));

  test('starts the first recommendation after the last album track', async ({
    context,
    page,
  }) => {
    await serveFixture(context, WITH_AUDIO);
    await openAlbum(page);
    await waitForAudio(page);
    await setCurrentTrack(page, 2);
    await playEnding(page);

    await expect.poll(() => clicks(page)).toContain('rec-1');
  });

  test('continues through recommendations', async ({ context, page }) => {
    await serveFixture(context, WITH_AUDIO);
    await openAlbum(page);
    await waitForAudio(page);
    await playRecommended(page, 1);
    await playEnding(page);

    await expect.poll(() => clicks(page)).toContain('rec-2');
  });

  test('leaves mid-album tracks to Bandcamp', async ({ context, page }) => {
    await serveFixture(context, WITH_AUDIO);
    await openAlbum(page);
    await waitForAudio(page);
    await playEnding(page);

    await page.waitForTimeout(2000);
    expect(await clicks(page)).toEqual([]);
  });

  test('does nothing when disabled', async ({ context, page }) => {
    await setSettings(context, { autoPlayNext: false });
    await serveFixture(context, WITH_AUDIO);
    await openAlbum(page);
    await waitForAudio(page);
    await setCurrentTrack(page, 2);
    await playEnding(page);

    await page.waitForTimeout(2000);
    expect(await clicks(page)).toEqual([]);
  });
});
