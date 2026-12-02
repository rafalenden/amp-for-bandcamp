import { isStreamUrl } from '../constants';

/**
 * The release that the playing track is from, as the page's player or the
 * playing item names it.
 */
function getPlayingRelease() {
  const player = document.querySelector<HTMLElement>(
    '.carousel-player [data-collect-item][data-collect-band]',
  );
  const item = document.querySelector<HTMLElement>(
    '.collection-item-container.playing[data-tralbumid]',
  );
  const key = player?.dataset.collectItem;
  const release = key
    ? { type: key[0], id: key.slice(1), band: player.dataset.collectBand }
    : {
        type: item?.dataset.tralbumtype,
        id: item?.dataset.tralbumid,
        band: item?.dataset.bandid,
      };
  const { type, id, band } = release;
  if (!type || !id || !band) return null;
  if (!/^[at]$/.test(type) || !/^\d+$/.test(id) || !/^\d+$/.test(band)) {
    return null;
  }
  return { type, id, band };
}

/**
 * Bandcamp plays tracks the listener owns in a higher quality, from URLs it
 * serves only to its own player. For those, this finds the stream that
 * everyone can play, which Bandcamp lists with the release's details. Other
 * URLs are returned as they are.
 */
export async function getPublicStreamUrl(url: string, signal: AbortSignal) {
  const { hostname, searchParams } = new URL(url);
  const encoding = searchParams.get('enc');
  if (hostname !== 'bandcamp.com' || !encoding || encoding === 'mp3-128') {
    return url;
  }
  const release = getPlayingRelease();
  if (!release) throw new Error('Unknown release for the playing track');

  const details = new URL('/api/mobile/25/tralbum_details', location.origin);
  details.search = String(
    new URLSearchParams({
      band_id: release.band,
      tralbum_type: release.type,
      tralbum_id: release.id,
    }),
  );
  const response = await fetch(details, { signal, credentials: 'omit' });
  if (!response.ok) throw new Error(`Release details: HTTP ${response.status}`);
  const { tracks } = (await response.json()) as {
    tracks?: { track_id?: number; streaming_url?: Record<string, unknown> }[];
  };
  const stream = tracks?.find(
    (track) => String(track.track_id) === searchParams.get('track_id'),
  )?.streaming_url?.['mp3-128'];
  if (typeof stream !== 'string' || !isStreamUrl(stream)) {
    throw new Error('No public stream for the playing track');
  }
  return stream;
}
