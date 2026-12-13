import { expect, it } from 'vitest';
import { aacSampleEntry, audioSpecificConfig, withMusic } from '$lib/utils/walkthroughMusic';
import { readMp4, writeMp4, type Mp4TrackData } from '$lib/utils/walkthroughVideo';

it('writes the AAC-LC config for 48 kHz stereo', () => {
  expect([...audioSpecificConfig(48000, 2)]).toEqual([0x11, 0x90]);
  const entry = aacSampleEntry(48000, 2, audioSpecificConfig(48000, 2), 160000);
  expect(new TextDecoder().decode(entry.subarray(4, 8))).toBe('mp4a');
  expect(new DataView(entry.buffer).getUint32(0)).toBe(entry.length);
  // The esds carries the config bytes.
  const text = [...entry].join(',');
  expect(text).toContain([0x05, 2, 0x11, 0x90].join(','));
});

it('lays the music under the picture, cut to its length, replacing the sound it had', () => {
  const frame = (n: number) => ({ data: new Uint8Array([n, 1, 2]), key: n % 30 === 0, duration: 3000 });
  const picture: Mp4TrackData = { kind: 'video', timescale: 90000, width: 64, height: 36, entries: [new Uint8Array([0, 0, 0, 8, 97, 118, 99, 49])], samples: Array.from({ length: 90 }, (_, i) => frame(i)) };
  const oldSound: Mp4TrackData = { kind: 'audio', timescale: 48000, width: 0, height: 0, entries: [aacSampleEntry(48000, 2, audioSpecificConfig(48000, 2), 1)], samples: [{ data: new Uint8Array([9]), key: true, duration: 48000 }] };
  const music: Mp4TrackData = { kind: 'audio', timescale: 48000, width: 0, height: 0, entries: [aacSampleEntry(48000, 2, audioSpecificConfig(48000, 2), 160000)], samples: Array.from({ length: 400 }, (_, i) => ({ data: new Uint8Array([i & 255, 7]), key: true, duration: 1024 })) };
  const out = readMp4(withMusic(writeMp4([picture, oldSound]), music));
  expect(out.map(t => t.kind)).toEqual(['video', 'audio']);
  expect(out[0].samples.length).toBe(90);
  const sound = out[1], seconds = sound.samples.reduce((n, s) => n + s.duration, 0) / 48000;
  expect(seconds).toBeGreaterThanOrEqual(3 - 1024 / 48000);
  expect(seconds).toBeLessThan(3 + 1024 / 48000 + 1e-9);
  expect([...sound.samples[5].data]).toEqual([5, 7]);
  expect([...out[0].samples[40].data]).toEqual([40, 1, 2]);
});
