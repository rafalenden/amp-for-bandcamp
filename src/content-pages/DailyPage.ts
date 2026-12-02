import { BasePage } from './BasePage';

/** A release embedded in an article, with its own play button and tracklist. */
const PLAYER = '.mplayer.player';

/**
 * Bandcamp Daily articles (daily.bandcamp.com).
 *
 * An article embeds one player per release it writes about. Each plays
 * through its own `<audio>` element; those are added to the end of the page in
 * the players' order, not inside them. A player is `.idle` until it is first
 * started, then `.playing` or `.paused`, and several can be paused at once.
 */
export class DailyPage extends BasePage {
  /** The audio element that last started playing. */
  audio: HTMLAudioElement | null = null;

  static override isMatch() {
    return !!document.querySelector(PLAYER);
  }

  override init() {
    // Added before the BPM display listens for the same event, so that it
    // already finds the new track when it looks.
    document.addEventListener(
      'play',
      (event) => {
        if (event.target instanceof HTMLAudioElement) this.audio = event.target;
      },
      true,
    );
    super.init();
  }

  /**
   * Articles are for reading, so leave space and the arrow keys to the page
   * until the visitor has started one of the players.
   */
  override hasPlayer() {
    return !!this._getPlayer();
  }

  /**
   * Daily moves on by itself, to the next track and then to the article's
   * next player, so running our own interval here would double-skip.
   */
  override setupAutoPlayNext() {
    if (this.autoPlayInterval) {
      clearInterval(this.autoPlayInterval);
      this.autoPlayInterval = null;
    }
  }

  override getAudioElement() {
    return this.audio ?? super.getAudioElement();
  }

  override togglePlayPause() {
    this._getPlayer()?.querySelector<HTMLElement>('.mpbutton')?.click();
  }

  override nextSong() {
    this._skip('next');
  }

  override prevSong() {
    this._skip('prev');
  }

  /** The release's button sits in a web component of Bandcamp's. */
  override addToWishlist() {
    this._getPlayer()
      ?.querySelector('wishlist-button')
      ?.shadowRoot?.querySelector<HTMLElement>('button')
      ?.click();
  }

  override openCurrentTrack() {
    const link =
      this._getPlayer()?.querySelector<HTMLAnchorElement>('a.mptralbum[href]');
    if (link) {
      window.open(link.href, '_blank');
    }
  }

  /** Before the time of the player that is playing. */
  override getBpmContainer() {
    return this._getPlayer()?.querySelector<HTMLElement>('.mptime') ?? null;
  }

  /**
   * The player that is playing or, while paused, the one that played last:
   * the one whose audio element is in the same place among its kind.
   */
  _getPlayer() {
    const playing = document.querySelector<HTMLElement>(`${PLAYER}.playing`);
    if (playing) return playing;

    const players = document.querySelectorAll<HTMLElement>(PLAYER);
    const index = this.audio
      ? [...document.querySelectorAll('audio')].indexOf(this.audio)
      : -1;
    return (
      players[index] ?? document.querySelector<HTMLElement>(`${PLAYER}.paused`)
    );
  }

  /**
   * Skips within the release. At either end of it, and in players that show a
   * single track without skip buttons, moves to the article's next or
   * previous player instead.
   */
  _skip(direction: 'next' | 'prev') {
    const player = this._getPlayer();
    if (!player) return;

    const button = player.querySelector<HTMLElement>(
      `.${direction}:not(.disabled)`,
    );
    if (button?.offsetParent) {
      button.click();
      return;
    }

    const players = [...document.querySelectorAll<HTMLElement>(PLAYER)];
    const sibling =
      players[players.indexOf(player) + (direction === 'next' ? 1 : -1)];
    if (!sibling) return;
    sibling.querySelector<HTMLElement>('.mpbutton')?.click();
    sibling.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}
