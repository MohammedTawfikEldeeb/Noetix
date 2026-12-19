/** AAC made by the page itself, for browsers that cannot make it (Safari before 26) or do it badly (Safari 26). */
import { registerAacEncoder } from '@mediabunny/aac-encoder';
import { AudioSample, AudioSampleSource, Mp4OutputFormat, NullTarget, Output } from 'mediabunny';

export interface AacPacket { data: Uint8Array; timestamp: number; duration: number }

let registered = false;

/** `pcm`: one channel. `alive` is called between the parts, and may throw to stop it. */
export async function encodeAac(pcm: Float32Array, sampleRate: number, bitrate: number, alive: (done: number) => void): Promise<AacPacket[]> {
  if (!registered) { registerAacEncoder(); registered = true; }
  const packets: AacPacket[] = [];
  const source = new AudioSampleSource({
    codec: 'aac',
    bitrate,
    onEncodedPacket: (packet) => {
      // The encoder warms up on a little silence from before the start, which a file cannot hold.
      if (packet.timestamp < 0) return;
      packets.push({ data: packet.data, timestamp: Math.round(packet.timestamp * 1e6), duration: Math.round(packet.duration * 1e6) });
    },
  });
  // Only the packets are wanted; the file they would make is thrown away.
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target: new NullTarget() });
  output.addAudioTrack(source);
  try {
    await output.start();
    const block = sampleRate;
    for (let offset = 0; offset < pcm.length; offset += block) {
      alive(offset / pcm.length);
      const sample = new AudioSample({ data: pcm.slice(offset, offset + block), format: 'f32-planar', numberOfChannels: 1, sampleRate, timestamp: offset / sampleRate });
      await source.add(sample);
      sample.close();
    }
    await output.finalize();
  } catch (cause) {
    await output.cancel().catch(() => undefined);
    throw cause;
  }
  return packets;
}
