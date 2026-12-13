import { describe, expect, it } from 'vitest';
import { muxMp4 } from '$lib/utils/walkthroughVideo';

type Box = { type: string; start: number; size: number; body: DataView; children?: Box[] };
const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'dinf']);
function parse(buf: Uint8Array, start = 0, end = buf.length): Box[] {
  const dv = new DataView(buf.buffer, buf.byteOffset), out: Box[] = [];
  for (let o = start; o < end;) {
    const size = dv.getUint32(o), type = new TextDecoder().decode(buf.slice(o + 4, o + 8));
    expect(size).toBeGreaterThanOrEqual(8);
    const b: Box = { type, start: o, size, body: new DataView(buf.buffer, buf.byteOffset + o + 8, size - 8) };
    if (CONTAINERS.has(type)) b.children = parse(buf, o + 8, o + size);
    out.push(b); o += size;
  }
  return out;
}
const find = (boxes: Box[], path: string[]): Box => {
  let b = boxes.find(x => x.type === path[0])!;
  for (const p of path.slice(1)) b = b.children!.find(x => x.type === p)!;
  return b;
};

describe('MP4 writer', () => {
  it('writes a box tree whose tables point at the frames', () => {
    const samples = Array.from({ length: 65 }, (_, i) => ({ data: new Uint8Array(10 + i).fill(i), key: i % 30 === 0, duration: 3000 }));
    const mp4 = muxMp4({ width: 1280, height: 720, timescale: 90000, avcC: new Uint8Array([1, 100, 0, 40, 255, 225, 0, 0, 1, 0, 0]), samples });
    const top = parse(mp4);
    expect(top.map(b => b.type)).toEqual(['ftyp', 'moov', 'mdat']);
    expect(top.reduce((n, b) => n + b.size, 0)).toBe(mp4.length);

    const mvhd = find(top, ['moov', 'mvhd']).body;
    expect(mvhd.getUint32(12)).toBe(1000);
    expect(mvhd.getUint32(16)).toBe(Math.round(65 * 3000 / 90));
    const tkhd = find(top, ['moov', 'trak', 'tkhd']).body;
    expect(tkhd.getUint32(76) / 65536).toBe(1280);
    expect(tkhd.getUint32(80) / 65536).toBe(720);
    const mdhd = find(top, ['moov', 'trak', 'mdia', 'mdhd']).body;
    expect(mdhd.getUint32(12)).toBe(90000);
    expect(mdhd.getUint32(16)).toBe(65 * 3000);

    const stbl = ['moov', 'trak', 'mdia', 'minf', 'stbl'];
    const stts = find(top, [...stbl, 'stts']).body;
    expect([stts.getUint32(4), stts.getUint32(8), stts.getUint32(12)]).toEqual([1, 65, 3000]);
    const stss = find(top, [...stbl, 'stss']).body;
    expect([stss.getUint32(4), stss.getUint32(8), stss.getUint32(12), stss.getUint32(16)]).toEqual([3, 1, 31, 61]);
    const stsz = find(top, [...stbl, 'stsz']).body;
    expect(stsz.getUint32(8)).toBe(65);
    expect(stsz.getUint32(12 + 4 * 64)).toBe(74);
    const stco = find(top, [...stbl, 'stco']).body;
    const offset = stco.getUint32(8), mdat = top[2];
    expect(offset).toBe(mdat.start + 8);
    expect(mp4[offset]).toBe(0);
    expect(mp4[offset + 10]).toBe(1);   // the second frame follows the first (10 bytes)
    expect(mp4[mp4.length - 1]).toBe(64);
    const stsd = find(top, [...stbl, 'stsd']);
    const entry = new TextDecoder().decode(mp4.slice(stsd.start + 20, stsd.start + 24));
    expect(entry).toBe('avc1');
    expect(new TextDecoder().decode(mp4).includes('avcC')).toBe(true);
  });
});
