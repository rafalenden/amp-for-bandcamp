/**
 * A rhythm also repeats at half and at double its tempo, so it is first found
 * within one octave, from this tempo up to double.
 */
const SLOWEST_BPM = 55;
/** How much of the rhythm must repeat, from 0 to 1, for there to be a beat. */
const MIN_SIMILARITY = 0.1;

const ANALYSIS_RATE = 22050;
const FRAME = 1024;
const HOP = 256;
const BANDS = 32;

/** In-place radix-2 FFT of a complex signal whose length is a power of two. */
function fft(re: Float32Array, im: Float32Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    for (let k = 0; k < half; k++) {
      const wr = Math.cos((Math.PI * k) / half);
      const wi = -Math.sin((Math.PI * k) / half);
      for (let a = k; a < n; a += size) {
        const b = a + half;
        const r = re[b]! * wr - im[b]! * wi;
        const i = re[b]! * wi + im[b]! * wr;
        re[b] = re[a]! - r;
        im[b] = im[a]! - i;
        re[a] = re[a]! + r;
        im[a] = im[a]! + i;
      }
    }
  }
}

/** Mixes the channels into one, at about the sample rate that is analysed. */
function mixDown(channels: Float32Array[], sampleRate: number) {
  const factor = Math.max(1, Math.round(sampleRate / ANALYSIS_RATE));
  const length = Math.floor((channels[0]?.length ?? 0) / factor);
  const samples = new Float32Array(length);
  for (const channel of channels) {
    for (let i = 0; i < length * factor; i++) {
      samples[Math.floor(i / factor)]! +=
        channel[i]! / factor / channels.length;
    }
  }
  return { samples, sampleRate: sampleRate / factor };
}

/**
 * How strongly new sounds start at each moment: the rise in loudness since the
 * moment before, summed over bands of the spectrum. A note, a snare and a kick
 * all count, whichever of them is the loudest in the mix.
 *
 * `brightness` is how loud the track's cymbals and hiss (from 4 kHz) are next
 * to its bass lines and lower notes (160 to 800 Hz), on a logarithmic scale.
 */
export function onsetStrength(samples: Float32Array, sampleRate: number) {
  const window = Float32Array.from(
    { length: FRAME },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME),
  );
  // Bands are narrow for low sounds and wide for high ones, as in hearing.
  const mel = (hz: number) => Math.log1p(hz / 700);
  const bandOf = Array.from({ length: FRAME / 2 }, (_, bin) => {
    const hz = (bin * sampleRate) / FRAME;
    return hz < 30
      ? -1
      : Math.min(BANDS - 1, Math.floor((mel(hz) / mel(10000)) * BANDS));
  });

  const bandsBetween = (from: number, to: number) =>
    Array.from({ length: BANDS }, (_, band) => band).filter((band) => {
      const middle = ((band + 0.5) / BANDS) * mel(10000);
      return middle >= mel(from) && middle < mel(to);
    });
  const low = bandsBetween(160, 800);
  const high = bandsBetween(4000, 10000);

  const count = Math.max(0, Math.floor((samples.length - FRAME) / HOP) + 1);
  const strength = new Float32Array(count);
  const re = new Float32Array(FRAME);
  const im = new Float32Array(FRAME);
  let previous = new Float32Array(BANDS);
  let current = new Float32Array(BANDS);
  let brightness = 0;
  for (let frame = 0; frame < count; frame++) {
    for (let i = 0; i < FRAME; i++) {
      re[i] = samples[frame * HOP + i]! * window[i]!;
    }
    im.fill(0);
    fft(re, im);
    current.fill(0);
    for (let bin = 0; bin < FRAME / 2; bin++) {
      const band = bandOf[bin]!;
      if (band >= 0) current[band]! += re[bin]! ** 2 + im[bin]! ** 2;
    }
    let rise = 0;
    for (let band = 0; band < BANDS; band++) {
      current[band] = Math.log1p(100 * Math.sqrt(current[band]!));
      if (frame) rise += Math.max(0, current[band]! - previous[band]!);
    }
    strength[frame] = rise;
    for (const band of high) brightness += current[band]! / high.length / count;
    for (const band of low) brightness -= current[band]! / low.length / count;
    [previous, current] = [current, previous];
  }
  return { strength, rate: sampleRate / HOP, brightness };
}

/** Subtracts the average of the surrounding second, so only peaks remain. */
function sharpen(strength: Float32Array, rate: number) {
  const reach = Math.round(rate / 2);
  const result = new Float32Array(strength.length);
  let sum = 0;
  let from = 0;
  let to = 0;
  for (let i = 0; i < strength.length; i++) {
    while (to < Math.min(strength.length, i + reach + 1))
      sum += strength[to++]!;
    while (from < i - reach) sum -= strength[from++]!;
    result[i] = Math.max(0, strength[i]! - sum / (to - from));
  }
  return result;
}

/**
 * How well the onsets match themselves when shifted by each number of frames,
 * from 0 to 1. This is measured in stretches of some seconds that all count
 * the same, so that no loud section decides and a drifting tempo still fits.
 */
function selfSimilarity(onsets: Float32Array, rate: number, maxLag: number) {
  const length = Math.min(onsets.length, Math.round(rate * 12) + maxLag);
  const step = Math.max(1, Math.round(rate * 6));
  const total = new Float32Array(maxLag + 1);
  for (let start = 0; start + length <= onsets.length; start += step) {
    const part = onsets.subarray(start, start + length);
    let mean = 0;
    for (const value of part) mean += value / length;
    let energy = 0;
    for (const value of part) energy += (value - mean) ** 2;
    if (!energy) continue;
    for (let lag = 0; lag <= maxLag; lag++) {
      let sum = 0;
      for (let i = lag; i < length; i++) {
        sum += (part[i]! - mean) * (part[i - lag]! - mean);
      }
      total[lag]! += (sum / energy) * (length / (length - lag));
    }
  }
  const scale = total[0] || 1;
  return total.map((value) => value / scale);
}

/** The value of `values` at a position between two indexes. */
function at(values: Float32Array, position: number) {
  const index = Math.floor(position);
  const fraction = position - index;
  return values[index]! * (1 - fraction) + (values[index + 1] ?? 0) * fraction;
}

/** How strongly the onsets of the whole track pulse, so many times a minute. */
function pulse(onsets: Float32Array, rate: number, perMinute: number) {
  const step = (2 * Math.PI * perMinute) / 60 / rate;
  let re = 0;
  let im = 0;
  for (let i = 0; i < onsets.length; i++) {
    re += onsets[i]! * Math.cos(step * i);
    im += onsets[i]! * Math.sin(step * i);
  }
  return Math.hypot(re, im);
}

/**
 * Whether a rhythm that fits both `slow` and double that is played at double.
 *
 * At 87 or 174 BPM this tells hip-hop from drum and bass: fast music plays
 * evenly between its beats and has bright cymbals, whereas slow music swings
 * its short notes, so little repeats at the same quarters of a beat
 * (`offbeats`). The slower the tempo, the likelier it is double. The numbers
 * were fitted to 550 tracks from Bandcamp's drum and bass, house, techno,
 * hip-hop, soul and dub pages.
 */
function isDoubleTime(slow: number, offbeats: number, brightness: number) {
  // Limited to what is usual, as drums without any other instrument are far
  // brighter than that, and say no more about the tempo.
  const usual = Math.min(-0.5, Math.max(-2.5, brightness));
  // Of those tracks, far more were at about 174 BPM than at half of that.
  const common = 0.3 * Math.exp(-((slow - 87) ** 2));
  return offbeats + 0.3 * usual - 1.8 * Math.log2(slow / 87) + common > -0.08;
}

/** Finds the tempo of the onsets in BPM, or null when they have no beat. */
function findTempo({
  strength,
  rate,
  brightness,
}: ReturnType<typeof onsetStrength>): number | null {
  const onsets = sharpen(strength, rate);
  const maxLag = Math.ceil(((60 * 4) / SLOWEST_BPM) * rate) + 1;
  if (onsets.length < maxLag * 2) return null;
  const similarity = selfSimilarity(onsets, rate, maxLag);
  /** How well the onsets repeat after each of these numbers of beats. */
  const fit = (bpm: number, beats: number[]) =>
    beats.reduce(
      (sum, count) => sum + at(similarity, ((60 * count) / bpm) * rate),
      0,
    ) / beats.length;

  // Beats and bars mostly divide by two. Counting three beats here as well
  // would favour tempos that are 3/4 or 4/3 of the real one.
  let slow = 0;
  let best = MIN_SIMILARITY;
  for (let bpm = SLOWEST_BPM; bpm < SLOWEST_BPM * 2; bpm *= 1.002) {
    const value = fit(bpm, [0.5, 1, 2, 4]);
    if (value > best) {
      best = value;
      slow = bpm;
    }
  }
  if (!slow) return null;

  const near = isDoubleTime(slow, fit(slow, [0.25, 0.75]), brightness)
    ? slow * 2
    : slow;

  // All the beats of the track tell close tempos apart better than four do.
  // Halves and quarters of a beat count too, as a beat itself may be silent.
  let tempo = near;
  let strongest = 0;
  for (let bpm = near * 0.99; bpm <= near * 1.01; bpm += 0.05) {
    let strength = 0;
    for (const parts of [1, 2, 4]) strength += pulse(onsets, rate, bpm * parts);
    if (strength > strongest) {
      strongest = strength;
      tempo = bpm;
    }
  }
  return tempo;
}

/** Finds the tempo of a track in BPM, or null when it has no beat. */
export function detectTempo(channels: Float32Array[], sampleRate: number) {
  const mix = mixDown(channels, sampleRate);
  return findTempo(onsetStrength(mix.samples, mix.sampleRate));
}
