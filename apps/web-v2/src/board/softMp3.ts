/** MP3 read by the page itself, for a browser that cannot, or that gives silence. */
import { MPEGDecoder } from 'mpg123-decoder';

/** One channel at the rate that is asked for. */
export async function decodeMp3(data: ArrayBuffer, sampleRate: number): Promise<Float32Array> {
  const decoder = new MPEGDecoder();
  await decoder.ready;
  try {
    const { channelData, samplesDecoded, sampleRate: from } = decoder.decode(new Uint8Array(data));
    const channels = channelData.filter((channel) => channel.length > 0);
    if (!channels.length || !samplesDecoded) throw new Error('no MP3 sound');
    const at = (i: number) => channels.reduce((sum, channel) => sum + (channel[i] ?? 0), 0) / channels.length;
    const out = new Float32Array(Math.floor((samplesDecoded * sampleRate) / from));
    for (let i = 0; i < out.length; i += 1) {
      const place = (i * from) / sampleRate;
      const before = Math.floor(place);
      out[i] = at(before) + (at(before + 1) - at(before)) * (place - before);
    }
    return out;
  } finally {
    decoder.free();
  }
}
