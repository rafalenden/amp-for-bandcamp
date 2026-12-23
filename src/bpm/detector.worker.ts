import { detectTempo } from './tempo';

export type DetectorRequest = {
  channels: Float32Array<ArrayBuffer>[];
  sampleRate: number;
};
/** The tempo in BPM, or null when the track has no beat. */
export type DetectorResult = number | null;

self.onmessage = ({ data }: MessageEvent<DetectorRequest>) => {
  const result: DetectorResult = detectTempo(data.channels, data.sampleRate);
  self.postMessage(result);
};
