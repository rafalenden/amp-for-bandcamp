import { DEFAULT_SHORTCUTS, sanitizeShortcuts } from './shortcuts';

export const MAX_SEEK_DURATION = 120;

export const DEFAULT_SETTINGS = {
  stickyPlayer: true,
  autoPlayNext: true,
  seekSeconds: 30,
  showLeaveWarning: true,
  showProgressBar: true,
  enableKeyboardShortcuts: true,
  volume: 100,
  muted: false,
  showBpm: true,
  shortcuts: DEFAULT_SHORTCUTS,
  /** Whether the popup's list of shortcuts is expanded. */
  shortcutsExpanded: true,
};

export type Settings = typeof DEFAULT_SETTINGS;
export type SettingsChanges = Partial<
  Record<keyof Settings, { newValue?: unknown; oldValue?: unknown }>
>;

export function mergeSettings(
  settings: Settings,
  changes: SettingsChanges,
): Settings {
  const next = { ...settings };
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    const change = changes[key];
    if (!change) continue;
    const value = change.newValue ?? DEFAULT_SETTINGS[key];
    if (key === 'shortcuts') {
      next.shortcuts = sanitizeShortcuts(value);
    } else if (typeof value === typeof DEFAULT_SETTINGS[key]) {
      Object.assign(next, { [key]: value });
    }
  }
  return next;
}

/**
 * Protocol between content scripts and the page-world audio hook
 * (`entrypoints/audio-hook.ts`). Both sides share the DOM but not JS objects,
 * so state travels through `<html>` data attributes and `window.postMessage`.
 */
export const AUDIO_HOOK = {
  /** `postMessage` payload marker. */
  source: 'amp-for-bandcamp',
  /** Set on `<html>` by the hook once it holds the page's audio element. */
  readyAttr: 'ampAudioHook',
  /** Set on `<html>` by the content script: desired volume, 0–100. */
  volumeAttr: 'ampVolume',
  /** Set on `<html>` by the hook: the URL of the audio the page last played. */
  srcAttr: 'ampAudioSrc',
} as const;

export type AudioHookMessage = {
  source: typeof AUDIO_HOOK.source;
  type: 'seek';
  /** Seconds relative to the current position. */
  delta: number;
};

/**
 * Whether `url` is a Bandcamp audio stream: a file on the `bcbits.com` CDN, or
 * the `stream_redirect` endpoint that the collection and feed players use,
 * which redirects to one. The background script downloads nothing else.
 */
export function isStreamUrl(url: string) {
  try {
    const { protocol, hostname, pathname, username, password } = new URL(url);
    return (
      protocol === 'https:' &&
      !username &&
      !password &&
      (hostname.endsWith('.bcbits.com') ||
        (hostname === 'bandcamp.com' && pathname === '/stream_redirect'))
    );
  } catch {
    return false;
  }
}

/** Identifies a track by its stream URL, ignoring the tokens that expire. */
export function bpmTrackKey(url: string) {
  try {
    const { searchParams, pathname } = new URL(url);
    return searchParams.get('track_id') ?? pathname;
  } catch {
    return url;
  }
}
