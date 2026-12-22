/**
 * Keyboard shortcuts: what they do, which keys they start on, and how a key
 * press is recorded, stored, matched and shown. Shared by the popup, where
 * shortcuts are changed, and the content script, which listens for them.
 */

/** Each action is named after the page method that performs it. */
export const SHORTCUT_ACTIONS = [
  ['togglePlayPause', 'Play/pause'],
  ['prevSong', 'Previous track'],
  ['nextSong', 'Next track'],
  ['fastForward', 'Seek forward'],
  ['rewind', 'Seek backward'],
  ['addToWishlist', 'Add track to wishlist'],
  ['toggleMute', 'Mute/unmute'],
  ['openCurrentTrack', 'Open track in a new tab'],
] as const;

export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number][0];

const MODIFIERS = ['ctrl', 'alt', 'shift', 'meta'] as const;

export type Shortcut = {
  /**
   * `KeyboardEvent.code`: the physical key. Unlike `key` it is the same in
   * every browser and on every system, whatever modifiers are held, so it is
   * what a key press is matched by.
   */
  code: string;
  /** `KeyboardEvent.key` when recorded: what the key types, for display. */
  key: string;
} & Record<(typeof MODIFIERS)[number], boolean>;

export type Shortcuts = Record<ShortcutAction, Shortcut>;

type KeyPress = Pick<
  KeyboardEvent,
  'code' | 'key' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'
>;

const plain = (code: string, key: string): Shortcut => ({
  code,
  key,
  ctrl: false,
  alt: false,
  shift: false,
  meta: false,
});

export const DEFAULT_SHORTCUTS: Shortcuts = {
  togglePlayPause: plain('Space', ' '),
  prevSong: plain('ArrowUp', 'ArrowUp'),
  nextSong: plain('ArrowDown', 'ArrowDown'),
  fastForward: plain('ArrowRight', 'ArrowRight'),
  rewind: plain('ArrowLeft', 'ArrowLeft'),
  addToWishlist: plain('KeyW', 'w'),
  toggleMute: plain('KeyM', 'm'),
  openCurrentTrack: plain('Enter', 'Enter'),
};

/** The keyboard's media keys always work, beside the shortcuts above. */
const MEDIA_KEYS = new Map<string, ShortcutAction>([
  ['MediaPlayPause', 'togglePlayPause'],
  ['MediaTrackPrevious', 'prevSong'],
  ['MediaTrackNext', 'nextSong'],
]);

/** Keys that only modify others. Firefox used to call the Meta key `OS`. */
const MODIFIER_KEYS = new Set([
  'Shift',
  'Control',
  'Alt',
  'AltGraph',
  'Meta',
  'OS',
  'Super',
  'Hyper',
  'Fn',
  'FnLock',
  'CapsLock',
  'NumLock',
  'ScrollLock',
  'Symbol',
  'SymbolLock',
]);

function isShortcut(value: unknown): value is Shortcut {
  if (typeof value !== 'object' || value === null) return false;
  const shortcut = value as Record<string, unknown>;
  return (
    typeof shortcut.code === 'string' &&
    shortcut.code !== '' &&
    typeof shortcut.key === 'string' &&
    MODIFIERS.every((modifier) => typeof shortcut[modifier] === 'boolean')
  );
}

/** Stored shortcuts, with the default for every one missing or malformed. */
export function sanitizeShortcuts(value: unknown): Shortcuts {
  const stored = (
    typeof value === 'object' && value !== null ? value : {}
  ) as Record<string, unknown>;
  const shortcuts = { ...DEFAULT_SHORTCUTS };
  for (const [action] of SHORTCUT_ACTIONS) {
    const shortcut = stored[action];
    if (isShortcut(shortcut)) {
      const { code, key, ctrl, alt, shift, meta } = shortcut;
      shortcuts[action] = { code, key, ctrl, alt, shift, meta };
    }
  }
  return shortcuts;
}

function sameKeys(a: Shortcut, b: Shortcut) {
  return (
    a.code === b.code &&
    MODIFIERS.every((modifier) => a[modifier] === b[modifier])
  );
}

export function isDefaultShortcuts(shortcuts: Shortcuts) {
  return SHORTCUT_ACTIONS.every(([action]) =>
    sameKeys(shortcuts[action], DEFAULT_SHORTCUTS[action]),
  );
}

/**
 * The shortcut a key press stands for, or null when it cannot be one: a
 * modifier on its own, text being composed, a key the browser does not
 * identify, or a key that is taken (Escape and Tab leave the recording, and
 * the media keys already have their job).
 */
export function shortcutFromEvent(
  event: KeyPress & Pick<KeyboardEvent, 'isComposing'>,
): Shortcut | null {
  if (
    !event.code ||
    event.code === 'Unidentified' ||
    event.isComposing ||
    event.key === 'Process' ||
    MODIFIER_KEYS.has(event.key) ||
    event.code === 'Escape' ||
    event.code === 'Tab' ||
    MEDIA_KEYS.has(event.code)
  ) {
    return null;
  }
  return {
    code: event.code,
    key: event.key,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
    meta: event.metaKey,
  };
}

/**
 * The action a key press starts, if any. Modifiers must match exactly, so a
 * plain `w` shortcut leaves the browser's own Ctrl+W or ⌘W alone.
 *
 * Two actions can share keys when a new version adds one whose default the
 * user had already given to another. The user's own choice wins then.
 */
export function findShortcutAction(
  shortcuts: Shortcuts,
  event: KeyPress,
): ShortcutAction | undefined {
  const mediaKey = MEDIA_KEYS.get(event.code);
  if (mediaKey) return mediaKey;
  const pressed: Shortcut = {
    code: event.code,
    key: event.key,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
    meta: event.metaKey,
  };
  const matches = SHORTCUT_ACTIONS.map(([action]) => action).filter((action) =>
    sameKeys(shortcuts[action], pressed),
  );
  return (
    matches.find((action) => !sameKeys(DEFAULT_SHORTCUTS[action], pressed)) ??
    matches[0]
  );
}

/**
 * Gives `action` a new shortcut. If another action already has those keys, it
 * takes over the ones `action` had, so every action keeps a shortcut and no
 * two share one.
 */
export function assignShortcut(
  shortcuts: Shortcuts,
  action: ShortcutAction,
  shortcut: Shortcut,
): Shortcuts {
  const next = { ...shortcuts, [action]: shortcut };
  const taken = SHORTCUT_ACTIONS.find(
    ([other]) => other !== action && sameKeys(shortcuts[other], shortcut),
  );
  if (taken) next[taken[0]] = shortcuts[action];
  return next;
}

export type Platform = 'mac' | 'windows' | 'other';

export function detectPlatform(): Platform {
  const { userAgentData } = navigator as Navigator & {
    userAgentData?: { platform?: string };
  };
  const name =
    userAgentData?.platform || navigator.platform || navigator.userAgent;
  // An iPad reports itself as a Mac, and has the same modifier keys.
  if (/mac|iphone|ipad|ipod/i.test(name)) return 'mac';
  if (/win/i.test(name)) return 'windows';
  return 'other';
}

/** Keys that are shown the same way on every layout. */
const KEY_NAMES: Record<string, string> = {
  Space: 'space',
  Enter: 'enter',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowRight: '→',
  ArrowLeft: '←',
  Backspace: 'backspace',
  Delete: 'delete',
  Insert: 'insert',
  Home: 'home',
  End: 'end',
  PageUp: 'page up',
  PageDown: 'page down',
};

/** What the punctuation keys type on a US layout, when `key` cannot say. */
const PUNCTUATION: Record<string, string> = {
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Comma: ',',
  Period: '.',
  Slash: '/',
};

function keyLabel({ code, key, alt, shift }: Shortcut) {
  if (KEY_NAMES[code]) return KEY_NAMES[code];

  const typesOneCharacter = [...key].length === 1 && key.trim() !== '';
  if (code.startsWith('Numpad')) {
    const name = code.slice('Numpad'.length);
    if (/^\d$/.test(name)) return `num ${name}`;
    return `num ${typesOneCharacter ? key : name.toLowerCase()}`;
  }

  // Show what the key types on the user's own layout (`z` where a French
  // keyboard has it), unless a modifier changed the character: ⌥W types `∑`
  // on a Mac, and Shift+2 types `@`.
  const isLetter = key.toLowerCase() !== key.toUpperCase();
  if (typesOneCharacter && !alt && (!shift || isLetter)) {
    return key.toLowerCase();
  }

  const letterOrDigit = /^(?:Key|Digit)(\w)$/.exec(code)?.[1];
  if (letterOrDigit) return letterOrDigit.toLowerCase();
  if (/^F\d+$/.test(code)) return code;
  return (
    PUNCTUATION[code] ??
    code.replace(/([a-z])([A-Z0-9])/g, '$1 $2').toLowerCase()
  );
}

/** The shortcut as each system writes it: `⇧⌘k` on a Mac, `ctrl+shift+k`. */
export function formatShortcut(shortcut: Shortcut, platform: Platform) {
  const key = keyLabel(shortcut);
  if (platform === 'mac') {
    const symbols = { ctrl: '⌃', alt: '⌥', shift: '⇧', meta: '⌘' };
    const held = MODIFIERS.filter((modifier) => shortcut[modifier])
      .map((modifier) => symbols[modifier])
      .join('');
    return held && key.length > 1 ? `${held} ${key}` : held + key;
  }
  const names = {
    ctrl: 'ctrl',
    alt: 'alt',
    shift: 'shift',
    meta: platform === 'windows' ? 'win' : 'meta',
  };
  return [
    ...MODIFIERS.filter((modifier) => shortcut[modifier]).map(
      (modifier) => names[modifier],
    ),
    key,
  ].join('+');
}
