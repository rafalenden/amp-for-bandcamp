import type { BrowserContext, Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { FIXTURE_ORIGIN, beatWav, serveFixture, setSettings } from './helpers';

async function album(context: BrowserContext, page: Page) {
  // Safari rejects cross-origin fetches in embedded extension pages even when
  // the background has host permissions. Keep this restriction in Chromium CI.
  await page.addInitScript(() => {
    if (window === window.top) return;
    window.fetch = () =>
      Promise.reject(
        new TypeError('Cross-origin fetch blocked in extension iframe'),
      );
  });
  const tralbum = JSON.stringify({
    trackinfo: [
      { track_num: 1, file: { 'mp3-128': 'https://audio.bcbits.com/one.wav' } },
      { track_num: 2, file: { 'mp3-128': 'https://audio.bcbits.com/two.wav' } },
      { track_num: 3 },
    ],
  });
  await context.route('https://amp-test.bandcamp.com/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      // The page forbids workers; the extension frame uses its own strict CSP.
      headers: { 'Content-Security-Policy': "worker-src 'none'" },
      body: `<!doctype html><div data-tralbum='${tralbum}'></div>
      <div class="inline_player"><span class="time">0:00</span></div>
      <input aria-label="Search"><audio></audio>
      <table id="track_table"><tbody>
        <tr class="current_track"><td class="track-number-col">1</td></tr>
        <tr><td class="track-number-col">2</td></tr>
        <tr><td class="track-number-col">3</td></tr>
      </tbody></table>`,
    }),
  );
  await page.goto('https://amp-test.bandcamp.com/album/test');
}

async function selectTrack(page: Page, number: number) {
  await page.locator('#track_table tr').evaluateAll((rows, current) => {
    rows.forEach((row, index) =>
      row.classList.toggle('current_track', index + 1 === current),
    );
  }, number);
}

test('detects in a packaged worker without blocking the album, and caches results', async ({
  context,
  page,
  extension,
}) => {
  const wav = beatWav(120, 180); // 32 MB, large enough to expose the old JSON audio transfer.
  let requests = 0;
  await extension.routeAudio(() => {
    requests++;
    return { contentType: 'audio/wav', body: wav };
  });
  const workers: string[] = [];
  page.on('worker', (worker) => workers.push(worker.url()));
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const durations: number[] = [];
    Object.assign(window, { bpmLongTasks: durations });
    new PerformanceObserver((list) =>
      durations.push(...list.getEntries().map((entry) => entry.duration)),
    ).observe({ type: 'longtask', buffered: true });
  });
  await album(context, page);
  await page.getByRole('textbox').fill('still responsive');
  await expect(page.locator('.bpm-display')).toHaveText('120 BPM', {
    timeout: 20000,
  });
  expect(workers.some((url) => url.includes('detector.worker-'))).toBe(true);
  expect(
    await page.evaluate(() =>
      Math.max(
        0,
        ...(window as unknown as { bpmLongTasks: number[] }).bpmLongTasks,
      ),
    ),
  ).toBeLessThan(500);
  await expect(page.locator('iframe')).toHaveCount(0);
  await selectTrack(page, 3);
  await expect(page.locator('.bpm-display')).toBeEmpty();
  await selectTrack(page, 1);
  await expect(page.locator('.bpm-display')).toHaveText('120 BPM');
  expect(requests).toBe(1);
});

test('cancels old tracks and settings changes without restoring stale BPM', async ({
  context,
  page,
  extension,
}) => {
  const wav = beatWav(150, 15);
  const firstTrack = beatWav(120, 15);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requested!: () => void;
  const started = new Promise<void>((resolve) => {
    requested = resolve;
  });
  await extension.routeAudio(async (url) => {
    if (url.endsWith('/two.wav'))
      return { contentType: 'audio/wav', body: wav };
    requested();
    await held;
    return { contentType: 'audio/wav', body: firstTrack };
  });
  await album(context, page);
  await started;
  await selectTrack(page, 2);
  await expect(page.locator('.bpm-display')).toHaveText('150 BPM');
  await selectTrack(page, 1);
  const popup = await extension.openPopup();
  const setting = popup.getByRole('checkbox', {
    name: 'Show BPM of the playing track',
  });
  await setting.uncheck();
  await expect(page.locator('iframe')).toHaveCount(0);
  release();
  await expect(page.locator('.bpm-display')).toBeEmpty();
  await setting.check();
  await expect(page.locator('.bpm-display')).toHaveText('120 BPM');
  await setting.uncheck();
  await expect(page.locator('.bpm-display')).toBeEmpty();
  await selectTrack(page, 2);
  await expect(page.locator('iframe')).toHaveCount(0);
});

test('cleans up failed audio analysis and can analyze the next track', async ({
  context,
  page,
  extension,
}) => {
  await extension.routeAudio((url) =>
    url.endsWith('/two.wav')
      ? { contentType: 'audio/wav', body: beatWav(120, 15) }
      : { body: 'not audio' },
  );
  const failure = page.waitForEvent('console', (message) =>
    message.text().includes('BPM analysis error'),
  );
  await album(context, page);
  await failure;
  await expect(page.locator('iframe')).toHaveCount(0);
  await expect(page.locator('.bpm-display')).toBeEmpty();
  await selectTrack(page, 2);
  await expect(page.locator('.bpm-display')).toHaveText('120 BPM');
});

// The player at the bottom of the collection and feed pages. Like Bandcamp's,
// its audio comes from `stream_redirect`, with tokens that change per request.
const stream = (track: number, token: string) =>
  `https://bandcamp.com/stream_redirect?enc=mp3-128&track_id=${track}&ts=1&t=${token}`;
const COLLECTION = `
  <div class="collection-container"></div>
  <div class="carousel-player">
    <div class="pos-dur"><span>00:00</span> / <span>01:00</span></div>
  </div>
  <audio></audio>`;

async function load(page: Page, src: string) {
  await page.locator('audio').evaluate((audio: HTMLAudioElement, url) => {
    audio.src = url;
  }, src);
}

test('shows the BPM of the playing track in the collection player', async ({
  context,
  page,
  extension,
}) => {
  const requests: string[] = [];
  await extension.routeAudio((url) => {
    requests.push(url);
    return {
      contentType: 'audio/wav',
      body: beatWav(url.includes('track_id=2') ? 150 : 120, 15),
    };
  });
  await serveFixture(context, COLLECTION);
  await page.goto(`${FIXTURE_ORIGIN}/fan`);
  const bpm = page.locator('.carousel-player .pos-dur .bpm-display');
  // Nothing is downloaded until a track is loaded into the player.
  await expect(bpm).toHaveCount(0);
  await expect(page.locator('iframe')).toHaveCount(0);

  const time = page.locator('.carousel-player .pos-dur');
  const height = (await time.boundingBox())!.height;
  await load(page, stream(1, 'a'));
  await expect(bpm).toHaveText('120 BPM');
  // The chip's border must not make the line taller and move the player.
  expect((await time.boundingBox())!.height).toBe(height);
  await load(page, stream(2, 'b'));
  await expect(bpm).toHaveText('150 BPM');
  // The same track again, with new tokens, is not downloaded twice.
  await load(page, stream(1, 'c'));
  await expect(bpm).toHaveText('120 BPM');
  expect(requests).toEqual([stream(1, 'a'), stream(2, 'b')]);

  await setSettings(context, { showBpm: false });
  await expect(bpm).toBeEmpty();
});

test('analyses the public stream of a track the listener owns', async ({
  context,
  page,
  extension,
}) => {
  const requests: string[] = [];
  await extension.routeAudio((url) => {
    requests.push(url);
    return { contentType: 'audio/wav', body: beatWav(120, 15) };
  });
  // Bandcamp plays owned tracks from a URL that only its own player may use.
  const owned =
    'https://bandcamp.com/stream_redirect?enc=mp3-v0&track_id=2&ts=1&t=a';
  const lookups: string[] = [];
  await serveFixture(
    context,
    COLLECTION.replace(
      '<div class="pos-dur">',
      '<div data-collect-item="a77" data-collect-band="5"></div><div class="pos-dur">',
    ),
  );
  await context.route(`${FIXTURE_ORIGIN}/api/**`, (route) => {
    lookups.push(new URL(route.request().url()).search);
    return route.fulfill({
      json: {
        tracks: [
          { track_id: 1, streaming_url: { 'mp3-128': stream(1, 'x') } },
          { track_id: 2, streaming_url: { 'mp3-128': stream(2, 'x') } },
        ],
      },
    });
  });
  await page.goto(`${FIXTURE_ORIGIN}/fan`);

  await load(page, owned);
  await expect(page.locator('.carousel-player .bpm-display')).toHaveText(
    '120 BPM',
  );
  expect(lookups).toEqual(['?band_id=5&tralbum_type=a&tralbum_id=77']);
  expect(requests).toEqual([stream(2, 'x')]);
});

// Feed stories play in place. Each ends in a row of buy and wishlist links;
// only some show a time, and one about a single track does not.
const feedStory = (n: number, time = true) => `<li class="story">
  <div class="collection-item-container track_play_hilite">
    ${
      time
        ? `<div class="track_play_time">
            <span class="time_elapsed">00:00</span>/<span class="time_total">01:00</span>
          </div>`
        : ''
    }
    <div class="tralbum-wrapper-collect-controls">
      <div class="collect-item"><span class="wishlist-msg">wishlist</span></div>
      ${time ? '' : '<span class="hear-more">hear more</span>'}
    </div>
  </div>
</li>`;
const FEED = `
  <div id="stories"><ul>${feedStory(1)}${feedStory(2)}${feedStory(3, false)}</ul></div>
  <audio></audio>`;

/** Plays story `n` (1-based) as Bandcamp does: marks it and loads its audio. */
async function playStory(page: Page, n: number) {
  await page
    .locator('.collection-item-container')
    .evaluateAll(
      (stories, current) =>
        stories.forEach((story, index) =>
          story.classList.toggle('playing', index + 1 === current),
        ),
      n,
    );
  await load(page, stream(n, 'a'));
}

test('shows the BPM beside the wishlist link of the playing feed story', async ({
  context,
  page,
  extension,
}) => {
  await extension.routeAudio((url) => ({
    contentType: 'audio/wav',
    body: beatWav(url.includes('track_id=1') ? 120 : 150, 15),
  }));
  await serveFixture(context, FEED);
  await page.goto(`${FIXTURE_ORIGIN}/feed`);
  const row = (n: number) =>
    page
      .locator('.story')
      .nth(n - 1)
      .locator('.tralbum-wrapper-collect-controls');

  // A story that shows a time has the BPM in the same place as one without.
  for (const [n, text] of [
    [1, '120 BPM'],
    [3, '150 BPM'],
  ] as const) {
    await playStory(page, n);
    const bpm = row(n).locator('> .bpm-display');
    await expect(bpm).toHaveText(text);
    // On the line of the links, at the other end of the row: after the last
    // of them, also one that Bandcamp adds once the BPM is there.
    if (n === 3) {
      await row(n).evaluate((element) =>
        element.append(element.querySelector('.hear-more')!),
      );
    }
    const chip = (await bpm.boundingBox())!;
    const link = (await row(n)
      .locator('> :not(.bpm-display)')
      .last()
      .boundingBox())!;
    const box = (await row(n).boundingBox())!;
    expect(chip.x + chip.width).toBeCloseTo(box.x + box.width, 0);
    expect(chip.x).toBeGreaterThan(link.x + link.width);
    expect(
      Math.abs(chip.y + chip.height / 2 - (link.y + link.height / 2)),
    ).toBeLessThan(2);
  }
  // The BPM follows playback from story to story.
  await expect(page.locator('.bpm-display')).toHaveCount(1);
});

// The albums that Bandcamp recommends under an album. Each lists the stream of
// one track, and they play in a player of their own, apart from the album's.
const recommendation = (n: number) => `<li class="recommended-album"
    data-audiourl='{"mp3-128":"${stream(n, 'a').replaceAll('&', '&amp;')}"}'>
  <div class="album-art-container" style="position: relative; width: 120px; height: 120px">
    <img class="album-art" alt="">
    <div class="play-button"></div>
  </div>
</li>`;
const RECOMMENDATIONS = `
  <div class="inline_player"><span class="time">0:00</span></div>
  <ul>${recommendation(1)}${recommendation(2)}</ul>
  <audio id="album" preload="auto" src="/audio.wav"></audio>
  <audio id="recommendations"></audio>`;

test('shows the BPM of the playing recommendation on its cover', async ({
  context,
  page,
  extension,
}) => {
  const requests: string[] = [];
  await extension.routeAudio((url) => {
    requests.push(url);
    return {
      contentType: 'audio/wav',
      body: beatWav(url.includes('track_id=2') ? 150 : 120, 15),
    };
  });
  await serveFixture(context, RECOMMENDATIONS);
  await page.goto(`${FIXTURE_ORIGIN}/album/test`);
  // Bandcamp marks the cover of a recommendation only while it plays.
  const mark = (n: number) =>
    page
      .locator('.album-art-container')
      .evaluateAll(
        (covers, current) =>
          covers.forEach((cover, index) =>
            cover.classList.toggle('playing', index + 1 === current),
          ),
        n,
      );
  const play = async (n: number) => {
    await page.locator('#album').evaluate((audio: HTMLAudioElement) => {
      audio.pause();
    });
    await mark(n);
    await page.locator('#recommendations').evaluate(
      (audio: HTMLAudioElement, url) => {
        audio.src = url;
      },
      stream(n, 'a'),
    );
  };
  const cover = (n: number) => page.locator('.album-art-container').nth(n - 1);
  const bpm = (n: number) => cover(n).locator('.bpm-display');

  // Nothing is downloaded until a recommendation plays.
  await page.waitForTimeout(500);
  await expect(page.locator('.bpm-display')).toHaveCount(0);
  expect(requests).toEqual([]);

  await play(1);
  await expect(bpm(1)).toHaveText('120 BPM');
  // In the lower right corner of the cover.
  const art = (await cover(1).boundingBox())!;
  const chip = (await bpm(1).boundingBox())!;
  expect(art.x + art.width - (chip.x + chip.width)).toBe(5);
  expect(art.y + art.height - (chip.y + chip.height)).toBe(5);

  // The BPM follows playback to the next recommendation.
  await play(2);
  await expect(bpm(2)).toHaveText('150 BPM');
  await expect(page.locator('.bpm-display')).toHaveCount(1);

  // A paused recommendation keeps its BPM, also when the setting comes back.
  await play(1);
  await expect(bpm(1)).toHaveText('120 BPM');
  await mark(0);
  await setSettings(context, { showBpm: false });
  await expect(bpm(1)).toBeEmpty();
  await setSettings(context, { showBpm: true });
  await expect(bpm(1)).toHaveText('120 BPM');
  expect(requests).toEqual([stream(1, 'a'), stream(2, 'a')]);

  // Once the album itself plays again, no recommendation shows a BPM.
  await page.locator('#album').evaluate((audio: HTMLAudioElement) => {
    return audio.play();
  });
  await expect(page.locator('.bpm-display')).toBeEmpty();
});

// A Daily article has a player per release, each with its own audio element
// at the end of the page.
const dailyPlayer = `<div class="mplayer player idle">
  <div class="mptime"><span>00:00</span><span>/</span><span>01:00</span></div>
</div>`;
const DAILY = `${dailyPlayer}${dailyPlayer}<audio></audio><audio></audio>`;

test('shows the BPM next to the time of the playing Daily player', async ({
  context,
  page,
  extension,
}) => {
  await extension.routeAudio((url) => ({
    contentType: 'audio/wav',
    body: beatWav(url.includes('/mp3-128/2') ? 150 : 120, 15),
  }));
  await serveFixture(context, DAILY);
  await page.goto(`${FIXTURE_ORIGIN}/lists/an-article`);
  await expect(page.locator('.bpm-display')).toHaveCount(0);

  // Starting a player pauses the one before it, which stays `.paused`.
  const play = (n: number) =>
    page.evaluate((current) => {
      document.querySelectorAll('.mplayer').forEach((player, index) => {
        const state =
          index + 1 === current
            ? 'playing'
            : player.classList.contains('idle')
              ? 'idle'
              : 'paused';
        player.className = `mplayer player ${state}`;
      });
      const audio = document.querySelectorAll('audio')[current - 1]!;
      audio.src = `https://t4.bcbits.com/stream/abc/mp3-128/${current}?token=a`;
      audio.dispatchEvent(new Event('play'));
    }, n);
  const bpm = (n: number) =>
    page
      .locator('.mplayer')
      .nth(n - 1)
      .locator('.mptime .bpm-display');

  await play(1);
  await expect(bpm(1)).toHaveText('120 BPM');
  // The chip comes before the time, which keeps its place at the right.
  await expect(page.locator('.mptime > :first-child').first()).toHaveClass(
    'bpm-display',
  );
  // The BPM follows playback to the next player.
  await play(2);
  await expect(bpm(2)).toHaveText('150 BPM');
  await expect(page.locator('.bpm-display')).toHaveCount(1);
});

// Like Bandcamp's discover page and homepage, the audio is never in the DOM.
const discover = (tracklist: string) => `
  <div id="DiscoverApp">
    <div class="floating-player">
      <div class="player-bar">
        <button class="play-pause-button" aria-label="Play" tracklistkey="${tracklist}"></button>
        <div class="track-progress">
          <span class="time">00:00</span>
          <input type="range" min="0" max="60" value="0">
          <span class="time">01:00</span>
        </div>
      </div>
    </div>
  </div>
  <script>
    const player = new Audio();
    window.playTrack = (url) => {
      player.src = url;
      player.play().catch(() => {});
    };
  </script>`;

const playTrack = (page: Page, url: string) =>
  page.evaluate(
    (src) =>
      (window as unknown as { playTrack(url: string): void }).playTrack(src),
    url,
  );

test('shows the BPM of the playing track in the floating player', async ({
  context,
  page,
  extension,
}) => {
  await extension.routeAudio((url) => ({
    contentType: 'audio/wav',
    body: beatWav(url.includes('/mp3-128/2') ? 150 : 120, 15),
  }));
  await serveFixture(context, discover('aggregated:track:results_grid'));
  await page.goto(`${FIXTURE_ORIGIN}/discover`);
  const bpm = page.locator('.player-bar .track-progress .bpm-display');

  // The audio hook is injected a moment after the page loads.
  await expect(async () => {
    await playTrack(page, 'https://t4.bcbits.com/stream/abc/mp3-128/1?token=a');
    await expect(bpm).toHaveText('120 BPM', { timeout: 5000 });
  }).toPass();
  await playTrack(page, 'https://t4.bcbits.com/stream/def/mp3-128/2?token=b');
  await expect(bpm).toHaveText('150 BPM');
});

test('does not download radio shows or audio from other sites', async ({
  context,
  page,
  extension,
}) => {
  const requests: string[] = [];
  await extension.routeAudio((url) => {
    requests.push(url);
    return { contentType: 'audio/wav', body: beatWav(120, 15) };
  });
  await serveFixture(context, discover('radio:7'));
  await page.goto(`${FIXTURE_ORIGIN}/discover`);
  const src = page.locator('html');

  await expect(async () => {
    await playTrack(page, 'https://t4.bcbits.com/stream/abc/mp3-128/1');
    await expect(src).toHaveAttribute('data-amp-audio-src', /mp3-128\/1$/, {
      timeout: 1000,
    });
  }).toPass();
  await playTrack(page, 'https://evil.example/t4.bcbits.com/track.mp3');
  await expect(src).toHaveAttribute('data-amp-audio-src', /evil\.example/);
  await page.locator('.play-pause-button').evaluate((button) => {
    button.setAttribute('tracklistkey', 'aggregated:track:results_grid');
  });
  await playTrack(page, 'https://evil.example/t4.bcbits.com/track.mp3');

  await page.waitForTimeout(500);
  await expect(page.locator('iframe')).toHaveCount(0);
  await expect(page.locator('.bpm-display')).toHaveCount(0);
  expect(requests).toEqual([]);
});
