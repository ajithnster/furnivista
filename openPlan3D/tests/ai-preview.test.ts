import { expect, it } from 'vitest';
import { previewPieces, previewStarts, PREVIEW_BUDGET } from '$lib/utils/aiWalkthrough';
import { cutMp4, readMp4, writeMp4, type Mp4TrackData } from '$lib/utils/walkthroughVideo';
import type { TourPose } from '$lib/utils/walkthroughTour';

const FPS = 30;
/** A plain 30 fps MP4 of `seconds`, a key frame every 2 s like the editor's. */
function video(seconds: number) {
  const track: Mp4TrackData = { kind: 'video', timescale: 90000, width: 64, height: 36, entries: [new Uint8Array([0, 0, 0, 8, 97, 118, 99, 49])],
    samples: Array.from({ length: seconds * FPS }, (_, i) => ({ data: new Uint8Array([i & 255]), key: i % (FPS * 2) === 0, duration: 3000 })) };
  return writeMp4([track]);
}
const pose = (o: Partial<TourPose>): TourPose => ({ x: 0, y: 0, eye: 168, yaw: 0, pitch: 0, fov: 66, caption: null, captionAlpha: 0, title: null, fade: 1, ...o });

it('cuts about the wanted seconds from the key frame at or before the start, at most 15 s', () => {
  const v = video(90);
  const a = cutMp4(v, 9, 12);
  expect(a.seconds).toBeCloseTo(12);
  expect(readMp4(a.bytes)[0].samples[0].data[0]).toBe((8 * FPS) & 255);
  expect(cutMp4(v, 0, 40).seconds).toBeLessThanOrEqual(15);
  expect(cutMp4(v, 84, 12).seconds).toBeCloseTo(6);          // to the end
});

it('previews the way in and the first work area, under the budget', () => {
  // 10 s aerial, then walking; the reception from 30 s, the workstations from 60 s.
  const poses = Array.from({ length: 100 * FPS }, (_, i) => {
    const t = i / FPS;
    if (t < 10) return pose({ eye: 2000 - t * 180, title: t < 4 ? { kind: 'intro', alpha: 1 } : null });
    if (t >= 60 && t < 75) return pose({ caption: 'Work area', captionKind: 'workstations', captionAlpha: 1 });
    if (t >= 30 && t < 40) return pose({ caption: 'Reception', captionKind: 'reception', captionAlpha: 1 });
    return pose({});
  });
  const starts = previewStarts(poses, FPS);
  expect(starts[0]).toBeGreaterThan(4); expect(starts[0]).toBeLessThan(10);
  expect(starts[1]).toBeCloseTo(58, 0);
  const pieces = previewPieces(video(100), starts);
  const billed = pieces.reduce((n, p) => n + p.billed, 0);
  expect(billed * 0.069504).toBeLessThanOrEqual(PREVIEW_BUDGET);
  expect(billed).toBeGreaterThanOrEqual(20);
});

it('previews a short tour as one clip', () => {
  const starts = previewStarts(Array.from({ length: 20 * FPS }, () => pose({})), FPS);
  expect(starts).toEqual([0]);
  const [only] = previewPieces(video(20), starts); expect(only.billed).toBeGreaterThanOrEqual(12); expect(only.billed).toBeLessThanOrEqual(15);
});
