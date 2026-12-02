import { FloatingPlayerPage } from './FloatingPlayerPage';

/**
 * Bandcamp Radio: the list of shows (bandcamp.com/radio), the shows of one
 * series (/radio/<series>) and a single show (/radio/<id>).
 *
 * A show is one long stream. The lists play it through the shared floating
 * player, whose pop-up tracklist jumps between the show's tracks. A show's own
 * page has that tracklist in the page instead (`.radio-show-view`), and its
 * player bar only appears once the show is started.
 */
export class RadioPage extends FloatingPlayerPage {
  static override isMatch() {
    return (
      /^\/radio(\/|$)/.test(window.location.pathname) &&
      !!document.querySelector('.floating-player')
    );
  }

  /**
   * The lists are for browsing, so leave space and the arrow keys to the page
   * until a show is loaded. A show's page has its show loaded from the start.
   */
  override hasPlayer() {
    return !!document.querySelector('.floating-player.has-track');
  }

  override togglePlayPause() {
    const button =
      this._getBarElement('.play-pause-button') ??
      document.querySelector<HTMLElement>(
        '.radio-show-view .play-pause-container .play-pause-button',
      );
    button?.click();
  }

  /** On a show's page the playing track is marked in the page's tracklist. */
  override _getCurrentRow() {
    return (
      document.querySelector<HTMLElement>(
        '.radio-show-view .track-list-item.currently-playing',
      ) ?? super._getCurrentRow()
    );
  }

  /** The page's tracklist is long, and does not follow the player. */
  override _playTracklistSibling(direction: 'next' | 'prev') {
    const row = super._playTracklistSibling(direction);
    row?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return row;
  }

  /**
   * Opens the playing show, as the homepage does. On the show's own page, it
   * opens the release of the track that is playing instead.
   */
  override openCurrentTrack() {
    const show = this._getPlayingShowId();
    if (show && show !== this._getPageShowId()) {
      window.open(new URL(`/radio/${show}`, window.location.origin), '_blank');
      return;
    }

    const link = this._getCurrentRow()?.querySelector<HTMLAnchorElement>(
      '.track-meta a[href]',
    );
    if (link) {
      window.open(link.href, '_blank');
    }
  }

  /** The bar's play button names what it plays, e.g. `radio:1026`. */
  _getPlayingShowId() {
    const tracklist =
      this._getBarElement('.play-pause-button')?.getAttribute('tracklistkey');
    return /^radio:(\d+)$/.exec(tracklist ?? '')?.[1] ?? null;
  }

  /** A show's address ends in its number: /radio/1026, /radio/<series>/1026. */
  _getPageShowId() {
    return /\/(\d+)\/?$/.exec(window.location.pathname)?.[1] ?? null;
  }
}
