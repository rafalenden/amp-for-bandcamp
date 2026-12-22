import type { Page } from '@playwright/test';
import { DEFAULT_SHORTCUTS } from '../src/shortcuts';
import { test, expect } from './fixtures';
import {
  FIXTURE_ORIGIN,
  expectToCloseWithoutAsking,
  audioState,
  playAudio,
  serveFixture,
  setSettings,
  waitForAudio,
  waitForShortcuts,
} from './helpers';

// The album controller is the simplest page that drives <audio> directly.
const ALBUM = `
  <div class="inline_player"><span class="time">0:00</span></div>
  <textarea aria-label="Notes"></textarea>
  <audio preload="auto" src="/audio.wav"></audio>`;

const currentTime = async (page: Page) => (await audioState(page)).currentTime;
const isPaused = async (page: Page) => (await audioState(page)).paused;

async function openAlbum(page: Page) {
  await page.goto(`${FIXTURE_ORIGIN}/album/test`);
  await waitForShortcuts(page);
  await waitForAudio(page);
}

async function seekTo(page: Page, time: number) {
  await page.locator('audio').evaluate((audio: HTMLAudioElement, t) => {
    audio.currentTime = t;
  }, time);
}

test('seeks by the stored duration and picks up changes live', async ({
  context,
  page,
}) => {
  await setSettings(context, { seekSeconds: 10, volume: 25 });
  await serveFixture(context, ALBUM);
  await openAlbum(page);
  expect((await audioState(page)).volume).toBe(0.25);

  await page.keyboard.press('Space');
  await expect.poll(() => isPaused(page)).toBe(false);
  let before = await currentTime(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => currentTime(page)).toBeGreaterThan(before + 9);
  expect(await currentTime(page)).toBeLessThan(before + 12);

  before = await currentTime(page);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => currentTime(page)).toBeLessThan(before - 8);

  await setSettings(context, { seekSeconds: 40 });
  await page.waitForTimeout(300); // storage.onChanged reaches the tab asynchronously
  before = await currentTime(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => currentTime(page)).toBeGreaterThan(before + 39);
  expect(await currentTime(page)).toBeLessThan(before + 42);
});

test('rewind stops at the start and fast-forward never skips past the end', async ({
  context,
  page,
}) => {
  await serveFixture(context, ALBUM);
  await openAlbum(page);
  await playAudio(page, 10);

  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => currentTime(page)).toBeLessThan(2);

  // 30 s seek with 20 s left: stay on the track instead of ending it.
  const duration = (await audioState(page)).duration;
  await seekTo(page, duration - 20);
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(300);
  expect(await currentTime(page)).toBeLessThan(duration - 18);
  expect(await isPaused(page)).toBe(false);
});

test('fast-forward is ignored while paused', async ({ context, page }) => {
  await serveFixture(context, ALBUM);
  await openAlbum(page);
  await seekTo(page, 5);

  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(300);
  expect(await currentTime(page)).toBe(5);
});

test('shortcuts can be disabled and are ignored while typing', async ({
  context,
  page,
}) => {
  await setSettings(context, { enableKeyboardShortcuts: false });
  await serveFixture(context, ALBUM);
  await page.goto(`${FIXTURE_ORIGIN}/album/test`);
  await expect(page.locator('.inline_player')).toHaveClass(/sticky/);
  await waitForAudio(page);

  await page.keyboard.press('Space');
  await page.waitForTimeout(300);
  expect(await isPaused(page)).toBe(true);

  await setSettings(context, { enableKeyboardShortcuts: true });
  await waitForShortcuts(page);

  await page.getByRole('textbox', { name: 'Notes' }).focus();
  await page.keyboard.press('Space');
  await page.waitForTimeout(300);
  expect(await isPaused(page)).toBe(true);
  await expect(page.getByRole('textbox', { name: 'Notes' })).toHaveValue(' ');

  await page.getByRole('textbox', { name: 'Notes' }).blur();
  await page.keyboard.press('Space');
  await expect.poll(() => isPaused(page)).toBe(false);
});

test('changed shortcuts replace the defaults and must match exactly', async ({
  context,
  page,
  extension,
}) => {
  await setSettings(context, {
    shortcuts: {
      ...DEFAULT_SHORTCUTS,
      togglePlayPause: {
        ...DEFAULT_SHORTCUTS.togglePlayPause,
        code: 'KeyP',
        key: 'p',
      },
      fastForward: {
        ...DEFAULT_SHORTCUTS.fastForward,
        code: 'KeyF',
        key: 'F',
        shift: true,
      },
    },
  });
  await serveFixture(context, ALBUM);
  await openAlbum(page);

  // The old key no longer plays, and the new one does not with a modifier.
  await page.keyboard.press('Space');
  await page.keyboard.press('Alt+p');
  await page.waitForTimeout(300);
  expect(await isPaused(page)).toBe(true);
  await page.keyboard.press('p');
  await expect.poll(() => isPaused(page)).toBe(false);

  let before = await currentTime(page);
  await page.keyboard.press('f');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(300);
  expect(await currentTime(page)).toBeLessThan(before + 5);
  await page.keyboard.press('Shift+F');
  await expect.poll(() => currentTime(page)).toBeGreaterThan(before + 29);

  // Anything stored that is not a shortcut falls back to the default key.
  await extension.setStorage({
    shortcuts: { togglePlayPause: 'p', fastForward: { code: 7 } },
  });
  await page.waitForTimeout(300);
  await page.keyboard.press('p');
  await page.waitForTimeout(300);
  expect(await isPaused(page)).toBe(false);
  await page.keyboard.press('Space');
  await expect.poll(() => isPaused(page)).toBe(true);
  await page.keyboard.press('Space');
  await expect.poll(() => isPaused(page)).toBe(false);
  before = await currentTime(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => currentTime(page)).toBeGreaterThan(before + 29);
});

test('a key the user chose wins over the default key of a newer action', async ({
  context,
  page,
  extension,
}) => {
  // Saved before the mute shortcut existed, with its default key taken.
  const { toggleMute: _, ...saved } = DEFAULT_SHORTCUTS;
  await extension.setStorage({
    volume: 50,
    shortcuts: {
      ...saved,
      openCurrentTrack: { ...saved.openCurrentTrack, code: 'KeyM', key: 'm' },
    },
  });
  await serveFixture(context, ALBUM);
  await openAlbum(page);

  await page.keyboard.press('m');
  await page.waitForTimeout(300);
  expect((await audioState(page)).volume).toBe(0.5);

  // Without that choice the key mutes.
  await setSettings(context, { shortcuts: DEFAULT_SHORTCUTS });
  await page.waitForTimeout(300);
  await page.keyboard.press('m');
  await expect.poll(async () => (await audioState(page)).volume).toBe(0);
});

test('volume applies to audio players added later', async ({
  context,
  page,
}) => {
  await setSettings(context, { volume: 60 });
  await serveFixture(context, `<div class="inline_player"></div>`);
  await page.goto(`${FIXTURE_ORIGIN}/album/test`);
  await waitForShortcuts(page);

  // The controller polls every second until Bandcamp inserts its player.
  await page.evaluate(() => {
    const audio = document.createElement('audio');
    audio.src = '/audio.wav';
    document.body.append(audio);
  });
  await expect
    .poll(async () => (await audioState(page)).volume)
    .toBeCloseTo(0.6);
});

test.describe('leave warning', () => {
  test('asks before leaving while music plays', async ({ context, page }) => {
    await serveFixture(context, ALBUM);
    await openAlbum(page);
    // Browsers only show the prompt after the user has interacted with the page.
    await page.keyboard.press('Space');
    await expect.poll(() => isPaused(page)).toBe(false);

    const dialog = page.waitForEvent('dialog');
    await page.close({ runBeforeUnload: true });
    expect((await dialog).type()).toBe('beforeunload');
    await (await dialog).dismiss();
    expect(page.isClosed()).toBe(false);
  });

  test('lets the page close while paused', async ({ context, page }) => {
    await serveFixture(context, ALBUM);
    await openAlbum(page);
    await page.keyboard.press('Space');
    await page.keyboard.press('Space');
    await expect.poll(() => isPaused(page)).toBe(true);

    await expectToCloseWithoutAsking(page);
  });

  test('can be disabled', async ({ context, page }) => {
    await serveFixture(context, ALBUM);
    await openAlbum(page);
    await page.keyboard.press('Space');
    await expect.poll(() => isPaused(page)).toBe(false);
    await setSettings(context, { showLeaveWarning: false });
    await page.waitForTimeout(300);

    await expectToCloseWithoutAsking(page);
  });
});

test('ignores Bandcamp pages without a supported player', async ({
  context,
  page,
}) => {
  await serveFixture(context, `<p>Nothing to control</p>`);
  await page.goto(`${FIXTURE_ORIGIN}/about`);
  await page.waitForTimeout(1500);

  const handled = await page.evaluate(() => {
    const event = new KeyboardEvent('keydown', {
      code: 'Space',
      bubbles: true,
      cancelable: true,
    });
    return !document.body.dispatchEvent(event);
  });
  expect(handled).toBe(false);
});
