import { BpmDisplay } from '../bpm/BpmDisplay';
import { isStreamUrl, type Settings, type SettingsChanges } from '../constants';
import { BasePage } from './BasePage';

export class AlbumPage extends BasePage {
  progressBarContainer: HTMLDivElement | null;
  _trackedAudios: Set<HTMLAudioElement>;
  private trackUrls?: Record<number, string>;
  private progressObserver?: MutationObserver;
  /** Stops the pinned player following the menu bar. */
  private unfollowMenubar?: () => void;
  /** The pinned player and what passes the page's background on to it. */
  private pageBackground: HTMLElement[] = [];
  /** Shows the BPM of a recommendation on its cover. */
  private recommendationBpm?: BpmDisplay;
  /** The recommendation whose BPM is shown. */
  private bpmRecommendation: HTMLElement | null = null;
  constructor(settings: Partial<Settings> = {}) {
    super(settings);
    this.progressBarContainer = null;
    this._trackedAudios = new Set();
  }

  override init() {
    super.init();

    this.setupStickyPlayer();
    this.setupProgressBar();
    this.setupTrackFollowing();
  }

  static override isMatch() {
    return !!document.querySelector<HTMLElement>('.inline_player');
  }

  // Enable autoplay only for related tracks as Bandcamp has it's own auto-play on album pages
  override setupAutoPlayNext() {
    if (this.autoPlayInterval) {
      clearInterval(this.autoPlayInterval);
    }

    if (!this.settings.autoPlayNext) {
      return;
    }

    this.autoPlayInterval = window.setInterval(() => {
      const audio = this.getAudioElement();
      const isAudioEnding =
        audio &&
        audio.duration - audio.currentTime <= 1 &&
        audio.paused === false;

      const isPlayingLastTrackFromAlbum =
        document.querySelector<HTMLElement>('#track_table tr.current_track') ===
        document.querySelector<HTMLElement>('#track_table tr:last-child');
      const isPlayingRelatedTrack = this.getPlayingRelatedTrack();

      if (
        isAudioEnding &&
        (isPlayingLastTrackFromAlbum || isPlayingRelatedTrack)
      ) {
        this.nextSong();
      }
    }, 700);
  }

  override applySettingsChanges(changes: SettingsChanges) {
    super.applySettingsChanges(changes);

    if (changes.stickyPlayer !== undefined) {
      this.setupStickyPlayer();
    }
    if (changes.showProgressBar !== undefined) {
      this.setupProgressBar();
    }
    if (changes.showBpm !== undefined) {
      this.recommendationBpm?.update();
    }
  }

  override togglePlayPause() {
    const audio = this.getAudioElement();
    if (audio && audio.readyState > 0) {
      audio.paused ? audio.play() : audio.pause();
    } else {
      document.querySelector<HTMLElement>('.playbutton, .playpause')?.click();
    }
  }

  override nextSong() {
    const nextButton = document.querySelector<HTMLElement>('.nextbutton');
    const isPlayingLastTrackFromAlbum =
      document.querySelector<HTMLElement>('#track_table tr.current_track') ===
      document.querySelector<HTMLElement>('#track_table tr:last-child');
    const playingRelatedTrack = this.getPlayingRelatedTrack();

    if (playingRelatedTrack) {
      playingRelatedTrack.parentElement?.nextElementSibling
        ?.querySelector<HTMLElement>('.play-button')
        ?.click();
    } else if (isPlayingLastTrackFromAlbum) {
      const firstRecommendedTrack = document.querySelector<HTMLElement>(
        '.recommended-album .play-button',
      );
      firstRecommendedTrack?.click();
      firstRecommendedTrack?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    } else if (nextButton) {
      nextButton.click();
    } else {
      super.nextSong();
    }
  }

  override prevSong() {
    const prevButton = document.querySelector<HTMLElement>('.prevbutton');
    const playingRelatedTrack = this.getPlayingRelatedTrack();
    const isPlayingFirstTrackFromRecommended =
      document.querySelector<HTMLElement>(
        '.recommendations-content .recommended-album .playing',
      )?.parentElement ===
      document.querySelector<HTMLElement>(
        '.recommendations-content .recommended-album:first-child',
      );

    if (isPlayingFirstTrackFromRecommended) {
      const lastTrackFromAlbum =
        document.querySelector<HTMLElement>(
          '#track_table tr:last-child .play_status',
        ) ?? document.querySelector<HTMLElement>('.playbutton');
      lastTrackFromAlbum?.click();
      lastTrackFromAlbum?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    } else if (playingRelatedTrack) {
      playingRelatedTrack?.parentElement?.previousElementSibling
        ?.querySelector<HTMLElement>('.play-button')
        ?.click();
    } else if (prevButton) {
      prevButton.click();
    } else {
      super.prevSong();
    }
  }

  override addToWishlist() {
    const playingRelatedTrack = this.getPlayingRelatedTrack();
    if (playingRelatedTrack) {
      const relatedTrackUrl =
        playingRelatedTrack.parentElement?.querySelector<HTMLAnchorElement>(
          'a.album-link',
        )?.href;
      if (relatedTrackUrl) window.open(relatedTrackUrl, '_blank');
    } else {
      document
        .querySelector<HTMLElement>(
          '.wishlist #wishlist-msg, .wishlisted #wishlisted-msg',
        )
        ?.click();
    }
  }

  override openCurrentTrack() {
    const playingRelatedTrack = this.getPlayingRelatedTrack();
    if (playingRelatedTrack) {
      const url =
        playingRelatedTrack.parentElement?.querySelector<HTMLAnchorElement>(
          'a.album-link',
        )?.href;
      if (url) window.open(url, '_blank');
    }
  }

  setupStickyPlayer() {
    const player = document.querySelector<HTMLElement>('.inline_player');
    if (!player) {
      return;
    }

    this.unfollowMenubar?.();
    this.unfollowMenubar = undefined;
    for (const element of this.pageBackground) {
      element.classList.remove('amp-page-background');
    }
    this.pageBackground = [];
    player.style.removeProperty('background-color');
    if (!this.settings.stickyPlayer) {
      player.classList.remove('sticky');
      return;
    }

    player.classList.add('sticky');
    this.followMenubar(player);
    this.matchPageBackground(player);
  }

  /**
   * The pinned player covers the page that scrolls under it, so it needs the
   * page's background. Bandcamp gives that to an element further up, and the
   * player and everything in between inherit it from there. That way it stays
   * the colour the page is shown in, also when a dark mode restyles it.
   */
  private matchPageBackground(player: HTMLElement) {
    const path = [player];
    for (let parent = player.parentElement; parent;) {
      const color = getComputedStyle(parent).backgroundColor;
      if (color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent') {
        this.pageBackground = path;
        for (const element of path) {
          element.classList.add('amp-page-background');
        }
        return;
      }
      path.push(parent);
      parent = parent.parentElement;
    }
    // A page without a background of its own: the album theme has the colour.
    try {
      const design = JSON.parse(
        document.getElementById('custom-design-rules-style')?.dataset.design ??
          '{}',
      );
      if (design.body_color) {
        player.style.backgroundColor = `#${design.body_color}`;
      }
    } catch (e) {
      console.error('[amp-for-bandcamp] Error parsing design data:', e);
    }
  }

  /**
   * Bandcamp has two menu bars and shows a visitor one of them: the older one
   * in the page, the newer one in a component of its own.
   */
  private getMenubars() {
    return [
      document.querySelector('#menubar-vm'),
      document.querySelector('header.menu-bar'),
      document
        .querySelector('menu-bar')
        ?.shadowRoot?.querySelector('header.menu-bar'),
    ].filter((bar): bar is Element => !!bar);
  }

  /**
   * The menu bar leaves on the way down the page and slides back in, fixed to
   * the window, on the way up. The pinned player stays below its lower edge,
   * which is measured in every frame while the bar may be moving: its height,
   * its speed and how far it hides differ between the two bars.
   */
  private followMenubar(player: HTMLElement) {
    let frame = 0;
    let until = 0;
    let bottom = -1;
    let bars: Element[] = [];
    const follow = () => {
      until = performance.now() + 500;
      frame ||= requestAnimationFrame(step);
    };
    // The bar changes a moment after the scrolling that causes it.
    const observer = new MutationObserver(follow);
    const step = () => {
      const found = this.getMenubars();
      if (
        found.length !== bars.length ||
        found.some((bar, index) => bar !== bars[index])
      ) {
        bars = found;
        observer.disconnect();
        for (const bar of bars) {
          observer.observe(bar, {
            attributes: true,
            attributeFilter: ['class'],
          });
        }
      }
      const edge = Math.max(
        0,
        ...bars.map((bar) => bar.getBoundingClientRect().bottom),
      );
      if (edge !== bottom) {
        bottom = edge;
        until = performance.now() + 500;
        player.style.setProperty('--amp-menubar-bottom', `${edge}px`);
      }
      frame = performance.now() < until ? requestAnimationFrame(step) : 0;
    };
    window.addEventListener('scroll', follow, { passive: true });
    window.addEventListener('resize', follow);
    follow();
    this.unfollowMenubar = () => {
      window.removeEventListener('scroll', follow);
      window.removeEventListener('resize', follow);
      observer.disconnect();
      cancelAnimationFrame(frame);
      player.style.removeProperty('--amp-menubar-bottom');
    };
  }

  /**
   * Stepping to the next or previous track, with the player's buttons or the
   * shortcuts that click them, brings the track's row into view when it is
   * outside the window or under the pinned player. A track that follows on
   * its own leaves the page where the listener has scrolled it.
   */
  setupTrackFollowing() {
    const table = document.querySelector<HTMLElement>('#track_table');
    if (!table) return;

    const getCurrent = () =>
      table.querySelector<HTMLElement>('tr.current_track');
    let current = getCurrent();
    let steppedAt = -Infinity;
    document.addEventListener(
      'click',
      (event) => {
        if (
          event.target instanceof Element &&
          event.target.closest(
            '.nextbutton, .prevbutton, .next_cell, .prev_cell',
          )
        ) {
          steppedAt = performance.now();
        }
      },
      true,
    );
    new MutationObserver(() => {
      const row = getCurrent();
      if (row === current) return;
      current = row;
      if (row && performance.now() - steppedAt < 1000) {
        steppedAt = -Infinity;
        this.scrollIntoViewIfHidden(row);
      }
    }).observe(table, {
      attributes: true,
      attributeFilter: ['class'],
      subtree: true,
    });
  }

  /**
   * Scrolls to an element that the window does not show in full, and no
   * further than it takes to show it, so the rest of the page stays put.
   */
  private scrollIntoViewIfHidden(element: HTMLElement) {
    // The menu bar and the pinned player cover the top of the window.
    const player = document.querySelector<HTMLElement>('.inline_player.sticky');
    const bars = this.getMenubars().map((bar) => bar.getBoundingClientRect());
    const top = Math.max(
      0,
      player?.getBoundingClientRect().bottom ?? 0,
      ...bars.map((bar) => bar.bottom),
    );
    const margin = 24;
    const rect = element.getBoundingClientRect();
    let by = 0;
    if (rect.top < top) {
      // Scrolling up brings the menu bar back, and the player down with it.
      const covered =
        (player?.offsetHeight ?? 0) +
        Math.max(0, ...bars.map((bar) => bar.height));
      by = rect.top - covered - margin;
    } else if (rect.bottom > window.innerHeight) {
      by = Math.min(rect.bottom - window.innerHeight + margin, rect.top - top);
    }
    if (by) window.scrollBy({ top: by, behavior: 'smooth' });
  }

  getPlayingRelatedTrack() {
    return document.querySelector<HTMLElement>('.recommended-album .playing');
  }

  getTrackUrls() {
    const tralbumEl = document.querySelector<HTMLElement>('[data-tralbum]');
    if (!tralbumEl) return {};

    try {
      const tralbum = JSON.parse(tralbumEl.dataset.tralbum ?? '{}');
      const urls: Record<number, string> = {};
      for (const track of tralbum.trackinfo || []) {
        if (!track.file) continue;
        const url = Object.values(track.file).find(
          (u) => typeof u === 'string' && /https:\/\/\w+\.bcbits\.com/.test(u),
        );
        if (typeof url === 'string') urls[track.track_num ?? 1] = url;
      }
      return urls;
    } catch {
      return {};
    }
  }

  getCurrentTrackNum(trackUrls: Record<number, string>) {
    const currentRow = document.querySelector<HTMLElement>(
      '#track_table tr.current_track .track-number-col',
    );
    if (currentRow) return parseInt(currentRow.textContent);

    // Single track page — return the first available track number
    const nums = Object.keys(trackUrls).map(Number);
    return nums[0] ?? 1;
  }

  /** The album's current track, known before anything has played. */
  override getBpmTrackUrl() {
    this.trackUrls ??= this.getTrackUrls();
    return this.trackUrls[this.getCurrentTrackNum(this.trackUrls)] ?? null;
  }

  /** After the time, which lines up with the track title above it. */
  override getBpmPosition() {
    return 'end' as const;
  }

  override getBpmContainer() {
    return (
      document.querySelector<HTMLElement>('.inline_player .time') ||
      document.querySelector<HTMLElement>('#trackInfoInner .time')
    );
  }

  override setupBpm() {
    super.setupBpm();
    const trackTable = document.querySelector<HTMLElement>('#track_table');
    if (trackTable) {
      new MutationObserver(() => this.bpm?.update()).observe(trackTable, {
        attributes: true,
        subtree: true,
      });
    }
    // The recommendations under the album play in a player of their own, so
    // their BPM has its own place: on the cover of the one that is playing.
    this.recommendationBpm = new BpmDisplay({
      isEnabled: () => this.settings.showBpm,
      getTrackUrl: () => this.getRecommendationTrackUrl(),
      getContainer: () =>
        this.getBpmRecommendation()?.querySelector<HTMLElement>(
          '.album-art-container',
        ) ?? null,
      getPosition: () => 'end',
    });
  }

  /**
   * The recommendation that is playing. Bandcamp no longer marks it once it
   * is paused, so it stays the one until the album itself plays again.
   */
  getBpmRecommendation() {
    const playing = this.getPlayingRelatedTrack();
    if (playing) {
      this.bpmRecommendation = playing.closest('.recommended-album');
    } else if (this.isPlaying()) {
      this.bpmRecommendation = null;
    }
    return this.bpmRecommendation;
  }

  /** Bandcamp lists each recommendation's stream with it. */
  getRecommendationTrackUrl() {
    try {
      const url: unknown = JSON.parse(
        this.getBpmRecommendation()?.dataset.audiourl ?? '{}',
      )['mp3-128'];
      return typeof url === 'string' && isStreamUrl(url) ? url : null;
    } catch {
      return null;
    }
  }

  setupProgressBar() {
    if (!this.settings.showProgressBar) {
      if (this.progressBarContainer) {
        this.progressBarContainer.style.display = 'none';
      }
      return;
    }

    const update = () => {
      if (!this.settings.showProgressBar) {
        hide();
        return;
      }
      const audio = this.getAudioElement();
      if (!audio || audio.paused || !audio.duration) return;

      const playingRelated = this.getPlayingRelatedTrack();
      const container = playingRelated
        ? playingRelated.closest('.recommended-album')
        : document.querySelector<HTMLElement>('#tralbumArt');

      if (!container) return;

      if (
        !this.progressBarContainer ||
        !container.contains(this.progressBarContainer)
      ) {
        if (this.progressBarContainer) this.progressBarContainer.remove();

        this.progressBarContainer = document.createElement('div');
        this.progressBarContainer.className =
          'playback-progress album-art-progress';
        this.progressBarContainer.innerHTML =
          '<div class="playback-progress-inner"></div>';

        let artChild: HTMLElement | null = container.querySelector('img');
        while (artChild && artChild.parentElement !== container) {
          artChild = artChild.parentElement;
        }
        if (artChild) {
          artChild.after(this.progressBarContainer);
        } else {
          container.appendChild(this.progressBarContainer);
        }
      }

      const innerBar = this.progressBarContainer.querySelector<HTMLElement>(
        '.playback-progress-inner',
      );
      if (innerBar)
        innerBar.style.width = `${(audio.currentTime / audio.duration) * 100}%`;
      this.progressBarContainer.style.display = 'block';
    };

    const hide = () => {
      if (this.progressBarContainer)
        this.progressBarContainer.style.display = 'none';
    };

    const attach = (audio: HTMLAudioElement) => {
      if (this._trackedAudios.has(audio)) return;
      this._trackedAudios.add(audio);
      audio.addEventListener('timeupdate', update);
      audio.addEventListener('play', update);
      audio.addEventListener('pause', update);
      audio.addEventListener('ended', hide);
    };

    document.querySelectorAll('audio').forEach(attach);
    update();
    if (this.progressObserver) return;
    this.progressObserver = new MutationObserver(() =>
      document.querySelectorAll('audio').forEach(attach),
    );
    this.progressObserver.observe(document.body, {
      childList: true,
      subtree: true,
    });
  }
}
