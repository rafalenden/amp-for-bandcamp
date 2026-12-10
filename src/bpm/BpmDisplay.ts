import { bpmTrackKey } from '../constants';
import { analyzeBpm } from './analyze';
import { getPublicStreamUrl } from './public-stream';

/** What a page tells the display about its player. */
export type BpmPlayer = {
  /** Whether the visitor has BPM turned on. */
  isEnabled(): boolean;
  /** The stream URL of the track loaded in the player, if any. */
  getTrackUrl(): string | null;
  /** The part of the player that the BPM is added to. */
  getContainer(): HTMLElement | null;
  /** Whether the BPM goes before or after what the container already shows. */
  getPosition(): 'start' | 'end';
};

/**
 * Shows the BPM of whichever track a page's player has loaded. Only that
 * track is analysed, one at a time, and results are kept for the page's
 * lifetime. A page with more than one player has a display for each.
 */
export class BpmDisplay {
  /** Results by `bpmTrackKey`. */
  private cache: Record<string, number> = {};
  /** The track whose BPM is shown or being analysed. */
  private key: string | null = null;
  private value: number | null = null;
  private analysis?: AbortController;
  private element?: HTMLElement;

  constructor(private player: BpmPlayer) {
    // Media events do not bubble; capturing on the document sees them all.
    for (const type of ['loadstart', 'play', 'emptied']) {
      document.addEventListener(type, () => this.update(), true);
    }
    window.addEventListener('pagehide', () => this.analysis?.abort());
    window.addEventListener('pageshow', (event) => {
      if (!event.persisted) return;
      this.key = null;
      this.update();
    });
    this.update();
  }

  /**
   * Analyses the track in the player if it changed. Pages call this when
   * something the display cannot see itself says the track may have changed.
   */
  update() {
    const url = this.player.isEnabled() ? this.player.getTrackUrl() : null;
    const key = url ? bpmTrackKey(url) : null;
    if (key !== this.key) {
      this.key = key;
      this.value = null;
      this.analysis?.abort();
      if (url && key) void this.analyze(url, key);
    }
    this.render();
  }

  private async analyze(url: string, key: string) {
    const analysis = new AbortController();
    this.analysis = analysis;
    try {
      const bpm =
        this.cache[key] ??
        (await analyzeBpm(
          await getPublicStreamUrl(url, analysis.signal),
          analysis.signal,
        ));
      if (analysis.signal.aborted) return;
      this.cache[key] = bpm;
      if (this.key === key) {
        this.value = bpm;
        this.render();
      }
    } catch (error) {
      if (!analysis.signal.aborted) {
        console.error('[amp-for-bandcamp] BPM analysis error:', error);
      }
    }
  }

  /** The player may have been redrawn since, so this finds its place again. */
  private render() {
    const container = this.player.getContainer();
    if (container && this.key && !container.contains(this.element ?? null)) {
      this.element ??= document.createElement('span');
      this.element.className = 'bpm-display';
      if (this.player.getPosition() === 'start') {
        container.prepend(this.element);
      } else {
        container.appendChild(this.element);
      }
    }
    const element = this.element;
    if (!element) return;
    // Where the time is a neighbour rather than the container, as in the bar
    // on discover and the homepage, the chip takes the time's colour from it.
    const time = container?.querySelector(':scope > .time');
    if (time) element.style.color = getComputedStyle(time).color;
    const text = this.value === null ? '' : `${this.value} BPM`;
    if (element.textContent !== text) element.textContent = text;
  }
}
