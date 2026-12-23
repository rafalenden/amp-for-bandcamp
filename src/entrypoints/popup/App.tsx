import { Fragment, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import {
  DEFAULT_SETTINGS,
  MAX_SEEK_DURATION,
  mergeSettings,
  type Settings,
  type SettingsChanges,
} from '../../constants';
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_ACTIONS,
  assignShortcut,
  detectPlatform,
  formatShortcut,
  isDefaultShortcuts,
  sanitizeShortcuts,
  shortcutFromEvent,
  type ShortcutAction,
  type Shortcuts,
} from '../../shortcuts';

const toggles = [
  [
    'showLeaveWarning',
    'leave-warning',
    'Warn when leaving the site during playback',
  ],
  ['stickyPlayer', 'sticky-player', 'Pin player to the top of the album page'],
  ['autoPlayNext', 'auto-play-next', 'Play next track automatically'],
  ['showProgressBar', 'progress-bar', 'Show progress bar on supported pages'],
  ['showBpm', 'bpm', 'Show BPM of the playing track'],
  [
    'enableKeyboardShortcuts',
    'keyboard-shortcuts',
    'Enable keyboard shortcuts',
  ],
] as const;

const platform = detectPlatform();

function SpeakerIcon({ silent }: { silent: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M11 5 6 9H2v6h4l5 4V5z" fill="currentColor" stroke="none" />
      {silent ? (
        <path d="m23 9-6 6M17 9l6 6" />
      ) : (
        <>
          <path d="M15.5 8.5a5 5 0 0 1 0 7" />
          <path d="M18.5 5.5a9 9 0 0 1 0 13" />
        </>
      )}
    </svg>
  );
}

/**
 * A counterclockwise arrow in a circle. It is drawn to match the help icon
 * (`.settings-help`): 14px across, with a ring that is 1px wide.
 */
function ResetIcon() {
  const stroke = 24 / 14;
  return (
    <svg
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r={12 - stroke / 2} />
      <path d="M7.05 12a4.95 4.95 0 1 0 4.95-4.95 5.36 5.36 0 0 0-3.71 1.51L7.05 9.8" />
      <path d="M7.05 7.05V9.8H9.8" />
    </svg>
  );
}

/** Points right beside a collapsed section, and down (in CSS) once expanded. */
function ChevronIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="12"
      height="12"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m9 5 7 7-7 7" />
    </svg>
  );
}

/**
 * The shortcuts, each on a keycap that is a button: clicking one records the
 * next key press as its new shortcut.
 */
function ShortcutList({
  shortcuts,
  onChange,
}: {
  shortcuts: Shortcuts;
  onChange: (shortcuts: Shortcuts) => void;
}) {
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  // The key whose release is still to come after it was recorded.
  const recordedCode = useRef<string | null>(null);

  useEffect(() => {
    if (!recording) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // Tab moves the focus on, which ends the recording.
      if (event.key === 'Tab') return;
      // Keep the key from doing anything else: Space would press the keycap
      // again, and Escape would close the popup.
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        setRecording(null);
        return;
      }
      // A held Enter that started the recording is not the new shortcut.
      if (event.repeat) return;
      const shortcut = shortcutFromEvent(event);
      if (!shortcut) return;
      recordedCode.current = event.code;
      onChange(assignShortcut(shortcuts, recording, shortcut));
      setRecording(null);
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [recording, shortcuts, onChange]);

  // A button is pressed when Space is released over it, so the release of a
  // recorded Space must not start the next recording.
  useEffect(() => {
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code !== recordedCode.current) return;
      event.preventDefault();
      recordedCode.current = null;
    };
    document.addEventListener('keyup', onKeyUp, true);
    return () => document.removeEventListener('keyup', onKeyUp, true);
  }, []);

  return (
    <>
      <dl>
        {SHORTCUT_ACTIONS.map(([action, description]) => {
          const label = formatShortcut(shortcuts[action], platform);
          const active = recording === action;
          return (
            <Fragment key={action}>
              <dt>
                <button
                  type="button"
                  className="shortcut-key"
                  aria-pressed={active}
                  aria-label={`Change shortcut for ${description}, now ${label}`}
                  title="Click to change"
                  onClick={(event) => {
                    // Safari and Firefox on macOS do not focus a clicked
                    // button, and the recording ends when it loses focus.
                    event.currentTarget.focus();
                    setRecording(active ? null : action);
                  }}
                  onBlur={() => setRecording(null)}
                >
                  <kbd>{label}</kbd>
                </button>
              </dt>
              <dd>
                {active ? (
                  <em role="status">Press a key, or esc to cancel</em>
                ) : (
                  description
                )}
              </dd>
            </Fragment>
          );
        })}
      </dl>
      <p className="shortcuts-footer">Click a key to change it.</p>
    </>
  );
}

export function App() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const onChanged = (changes: SettingsChanges, area: string) => {
      if (area === 'sync')
        setSettings((previous) => mergeSettings(previous, changes));
    };
    browser.storage.onChanged.addListener(onChanged);
    browser.storage.sync
      .get(DEFAULT_SETTINGS)
      .then((items) => {
        if (active) {
          setSettings({
            ...(items as Settings),
            shortcuts: sanitizeShortcuts(items.shortcuts),
          });
          setLoaded(true);
        }
      })
      .catch(() => {
        if (active)
          setError('Could not load settings. Please reopen the popup.');
      });
    return () => {
      active = false;
      browser.storage.onChanged.removeListener(onChanged);
    };
  }, []);

  // Browsers focus the first control when the popup opens, which leaves a
  // focus ring on the mute button. Drop that automatic focus, but only until
  // the user interacts, so Tab and clicks still focus normally.
  useEffect(() => {
    const blur = () => {
      if (document.activeElement instanceof HTMLElement)
        document.activeElement.blur();
    };
    const stop = () => {
      window.clearTimeout(timer);
      document.removeEventListener('focusin', blur);
      document.removeEventListener('keydown', stop, true);
      document.removeEventListener('pointerdown', stop, true);
    };
    const timer = window.setTimeout(stop, 1000);
    document.addEventListener('focusin', blur);
    document.addEventListener('keydown', stop, true);
    document.addEventListener('pointerdown', stop, true);
    blur();
    return stop;
  }, []);

  function update(changes: Partial<Settings>) {
    setSettings((previous) => ({ ...previous, ...changes }));
    setError(null);
    browser.storage.sync.set(changes).catch(() => {
      setError('Could not save settings. Please try again.');
    });
  }

  // While muted the slider reads 0; the chosen volume is kept for unmuting.
  const effectiveVolume = settings.muted ? 0 : settings.volume;

  return (
    <>
      <h1>Amp for Bandcamp</h1>
      {error && <p role="alert">{error}</p>}
      <fieldset className="settings" disabled={!loaded}>
        <legend>Settings</legend>
        <div className="settings-slider settings-volume">
          <label htmlFor="volumeSlider">Track volume</label>
          <button
            type="button"
            id="muteButton"
            className="mute-button"
            aria-pressed={settings.muted}
            aria-label={settings.muted ? 'Unmute' : 'Mute'}
            title={settings.muted ? 'Unmute' : 'Mute'}
            onClick={() => update({ muted: !settings.muted })}
          >
            <SpeakerIcon silent={effectiveVolume === 0} />
          </button>
          <span id="volumeValue">{effectiveVolume}%</span>
          <input
            type="range"
            id="volumeSlider"
            min={0}
            max={100}
            step={1}
            value={effectiveVolume}
            onChange={(event) =>
              update({ volume: Number(event.target.value), muted: false })
            }
          />
        </div>
        {settings.enableKeyboardShortcuts && (
          <label id="seekDurationSection" className="settings-slider">
            Seek duration{' '}
            <span id="seekSecondsValue">{settings.seekSeconds}s</span>
            <input
              type="range"
              id="seekSeconds"
              min={5}
              max={MAX_SEEK_DURATION}
              step={5}
              value={settings.seekSeconds}
              onChange={(event) =>
                update({ seekSeconds: Number(event.target.value) })
              }
            />
          </label>
        )}
        {toggles.map(([key, className, label]) => (
          <label key={key} className={`settings-${className}`}>
            <input
              type="checkbox"
              id={key}
              checked={settings[key]}
              onChange={(event) => update({ [key]: event.target.checked })}
            />
            {label}
            {key === 'showProgressBar' && (
              <span
                className="settings-help"
                title="Currently, the custom progress bar is supported on the feed and album pages (for related tracks)."
              >
                i
              </span>
            )}
          </label>
        ))}
      </fieldset>
      {settings.enableKeyboardShortcuts && (
        <fieldset
          className="shortcuts"
          id="keyboardShortcutsSection"
          disabled={!loaded}
        >
          <legend>
            <button
              type="button"
              className="shortcuts-toggle"
              aria-expanded={settings.shortcutsExpanded}
              onClick={() =>
                update({ shortcutsExpanded: !settings.shortcutsExpanded })
              }
            >
              Keyboard Shortcuts
              <ChevronIcon />
            </button>
            {settings.shortcutsExpanded &&
              !isDefaultShortcuts(settings.shortcuts) && (
                <button
                  type="button"
                  id="resetShortcuts"
                  className="shortcuts-reset"
                  aria-label="Reset shortcuts"
                  title="Reset shortcuts"
                  onClick={() => update({ shortcuts: DEFAULT_SHORTCUTS })}
                >
                  <ResetIcon />
                </button>
              )}
          </legend>
          {settings.shortcutsExpanded && (
            <ShortcutList
              shortcuts={settings.shortcuts}
              onChange={(shortcuts) => update({ shortcuts })}
            />
          )}
        </fieldset>
      )}
    </>
  );
}
