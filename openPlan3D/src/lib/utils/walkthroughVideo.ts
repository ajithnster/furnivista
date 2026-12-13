/**
 * Turning rendered frames into a video file, in the browser.
 *
 * Where the browser can encode H.264 (WebCodecs, in current Chrome, Edge and Safari), frames are encoded as
 * fast as they render and written into an MP4 here (a plain one-track file: no library needed). Elsewhere
 * (Firefox) the canvas is recorded as WebM at real-time pace instead.
 */

import type { TourPose } from './walkthroughTour';

/** Draws the camera's view of one pose of the tour (the 3D view provides it). */
export interface TourRenderer { canvas: HTMLCanvasElement; render(pose: TourPose): void; dispose(): void }
/** Makes one: 'final' for the video (full lighting, ambient occlusion), 'preview' for a quick look. */
export type MakeTourRenderer = (width: number, height: number, quality?: 'final' | 'preview') => TourRenderer;

// ---------------------------------------------------------------------------------------------
// MP4 files: written, read, cut into pieces and joined (plain MP4s with a video and maybe a sound track)
// ---------------------------------------------------------------------------------------------

export interface Mp4Sample {
  data: Uint8Array; key: boolean; /** In timescale units. */ duration: number;
  /** Composition offset (frames shown out of decode order). */ cts?: number;
  /** Which sample entry (codec settings) it uses, 0-based. */ entry?: number;
  /** Samples with the same chunk number are stored together. */ chunk?: number;
}
export interface Mp4TrackData {
  kind: 'video' | 'audio'; timescale: number; width: number; height: number;
  /** Whole sample entry boxes (avc1, mp4a, …): the codec settings. */ entries: Uint8Array[];
  samples: Mp4Sample[];
  /** Media time skipped at the start (edit list), in timescale units. */ skip?: number;
}
/** Our own encoder's output: one H.264 track. */
export interface Mp4Track { width: number; height: number; timescale: number; /** AVCDecoderConfigurationRecord. */ avcC: Uint8Array; samples: Mp4Sample[] }

const enc = new TextEncoder();
function box(type: string, ...parts: (Uint8Array | number[])[]): Uint8Array {
  const len = 8 + parts.reduce((n, p) => n + p.length, 0), out = new Uint8Array(len), dv = new DataView(out.buffer);
  dv.setUint32(0, len); out.set(enc.encode(type), 4);
  let o = 8;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number) => [(n >>> 8) & 255, n & 255];
const zeros = (n: number) => new Array<number>(n).fill(0);
const full = (version: number, flags: number) => [version, (flags >>> 16) & 255, (flags >>> 8) & 255, flags & 255];
const MATRIX = [...u32(0x10000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x10000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x40000000)];

/** Run-length table rows: [count, value] for consecutive equal values. */
function runs(values: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const v of values) { const last = out[out.length - 1]; if (last && last[1] === v) last[0]++; else out.push([1, v]); }
  return out;
}

/** A playable MP4 of these tracks (moov first, so it starts playing before it has all loaded). */
export function writeMp4(tracks: Mp4TrackData[]): Uint8Array {
  const movieScale = 1000;
  const ftyp = box('ftyp', enc.encode('isom'), u32(512), enc.encode('isomiso2avc1mp41'));
  // Chunks: runs of samples with the same chunk number, stored clip by clip, each clip's tracks together.
  type Chunk = { track: number; group: number; first: number; count: number; entry: number; bytes: number };
  const chunks: Chunk[] = [];
  tracks.forEach((t, ti) => {
    t.samples.forEach((s, i) => {
      const last = chunks[chunks.length - 1], group = s.chunk ?? 0, entry = s.entry ?? 0;
      if (last && last.track === ti && last.group === group && last.entry === entry) { last.count++; last.bytes += s.data.length; }
      else chunks.push({ track: ti, group, first: i, count: 1, entry, bytes: s.data.length });
    });
  });
  const order = [...chunks].sort((a, b) => a.group - b.group || a.track - b.track || a.first - b.first);
  const durations = tracks.map(t => t.samples.reduce((n, s) => n + s.duration, 0));
  const shown = tracks.map((t, i) => Math.round((durations[i] - (t.skip ?? 0)) / t.timescale * movieScale));
  const movieDuration = Math.max(0, ...shown);

  const build = (offsets: Map<Chunk, number>) => {
    const traks = tracks.map((t, ti) => {
      const own = chunks.filter(c => c.track === ti), n = t.samples.length, video = t.kind === 'video';
      const stts = runs(t.samples.map(s => s.duration));
      const cts = t.samples.map(s => s.cts ?? 0), hasCts = cts.some(c => c !== 0), negative = cts.some(c => c < 0);
      const keys = t.samples.flatMap((s, i) => s.key ? [i + 1] : []);
      const stsc: number[][] = [];
      own.forEach((c, i) => { const last = stsc[stsc.length - 1]; if (!last || last[1] !== c.count || last[2] !== c.entry + 1) stsc.push([i + 1, c.count, c.entry + 1]); });
      const stbl = box('stbl',
        box('stsd', full(0, 0), u32(t.entries.length), ...t.entries),
        box('stts', full(0, 0), u32(stts.length), stts.flatMap(([c, v]) => [...u32(c), ...u32(v)])),
        ...(hasCts ? [box('ctts', full(negative ? 1 : 0, 0), u32(runs(cts).length), runs(cts).flatMap(([c, v]) => [...u32(c), ...u32(v)]))] : []),
        ...(video && keys.length < n ? [box('stss', full(0, 0), u32(keys.length), keys.flatMap(u32))] : []),
        box('stsc', full(0, 0), u32(stsc.length), stsc.flat().flatMap(u32)),
        box('stsz', full(0, 0), u32(0), u32(n), t.samples.flatMap(s => u32(s.data.length))),
        box('stco', full(0, 0), u32(own.length), own.flatMap(c => u32(offsets.get(c) ?? 0))));
      const minf = box('minf',
        video ? box('vmhd', full(0, 1), zeros(8)) : box('smhd', full(0, 0), zeros(4)),
        box('dinf', box('dref', full(0, 0), u32(1), box('url ', full(0, 1)))),
        stbl);
      const mdia = box('mdia',
        box('mdhd', full(0, 0), u32(0), u32(0), u32(t.timescale), u32(durations[ti]), u16(0x55c4), u16(0)),
        box('hdlr', full(0, 0), u32(0), enc.encode(video ? 'vide' : 'soun'), zeros(12), enc.encode(video ? 'VideoHandler\0' : 'SoundHandler\0')),
        minf);
      const edts = t.skip ? [box('edts', box('elst', full(0, 0), u32(1), u32(shown[ti]), u32(t.skip), u32(0x10000)))] : [];
      return box('trak',
        box('tkhd', full(0, 3), u32(0), u32(0), u32(ti + 1), u32(0), u32(shown[ti]), zeros(8), u16(0), u16(video ? 0 : 1), u16(video ? 0 : 0x100), u16(0), MATRIX,
          u32(video ? t.width * 65536 : 0), u32(video ? t.height * 65536 : 0)),
        ...edts, mdia);
    });
    return box('moov',
      box('mvhd', full(0, 0), u32(0), u32(0), u32(movieScale), u32(movieDuration), u32(0x10000), u16(0x100), zeros(10), MATRIX, zeros(24), u32(tracks.length + 1)),
      ...traks);
  };
  const moovSize = build(new Map()).length;
  const offsets = new Map<Chunk, number>();
  let at = ftyp.length + moovSize + 8;
  for (const c of order) { offsets.set(c, at); at += c.bytes; }
  const moov = build(offsets);
  const out = new Uint8Array(at);
  out.set(ftyp, 0); out.set(moov, ftyp.length);
  new DataView(out.buffer).setUint32(ftyp.length + moov.length, at - ftyp.length - moov.length); out.set(enc.encode('mdat'), ftyp.length + moov.length + 4);
  for (const c of order) {
    let o = offsets.get(c)!;
    for (const s of tracks[c.track].samples.slice(c.first, c.first + c.count)) { out.set(s.data, o); o += s.data.length; }
  }
  return out;
}

/** Our encoder's frames as an MP4. */
export function muxMp4(t: Mp4Track): Uint8Array {
  const avc1 = box('avc1', zeros(6), u16(1), zeros(16), u16(t.width), u16(t.height), u32(0x480000), u32(0x480000), u32(0),
    u16(1), new Uint8Array(32), u16(0x18), u16(0xffff), box('avcC', t.avcC));
  return writeMp4([{ kind: 'video', timescale: t.timescale, width: t.width, height: t.height, entries: [avc1], samples: t.samples }]);
}

/** The video and sound tracks of an MP4 (not fragmented), their samples pointing into `bytes`. */
export function readMp4(bytes: Uint8Array): Mp4TrackData[] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), dec = new TextDecoder('latin1');
  type B = { type: string; start: number; end: number; body: number };
  const children = (start: number, end: number): B[] => {
    const out: B[] = [];
    for (let o = start; o + 8 <= end;) {
      let size = dv.getUint32(o), body = o + 8;
      if (size === 1) { size = Number(dv.getBigUint64(o + 8)); body = o + 16; } else if (size === 0) size = end - o;
      if (size < 8 || o + size > end) break;
      out.push({ type: dec.decode(bytes.subarray(o + 4, o + 8)), start: o, end: o + size, body });
      o += size;
    }
    return out;
  };
  const find = (list: B[], ...path: string[]): B | undefined => {
    let b: B | undefined;
    for (const t of path) { b = list.find(x => x.type === t); if (!b) return undefined; list = children(b.body, b.end); }
    return b;
  };
  const moov = find(children(0, bytes.length), 'moov');
  if (!moov) throw new Error('Not an MP4 with a movie header');
  const tracks: Mp4TrackData[] = [];
  for (const trak of children(moov.body, moov.end).filter(b => b.type === 'trak')) {
    const kids = children(trak.body, trak.end);
    const hdlr = find(kids, 'mdia', 'hdlr'), mdhd = find(kids, 'mdia', 'mdhd'), tkhd = find(kids, 'tkhd');
    const stbl = find(kids, 'mdia', 'minf', 'stbl');
    if (!hdlr || !mdhd || !stbl || !tkhd) continue;
    const handler = dec.decode(bytes.subarray(hdlr.body + 8, hdlr.body + 12));
    if (handler !== 'vide' && handler !== 'soun') continue;
    const v1 = (b: B) => bytes[b.body] === 1;
    const timescale = dv.getUint32(mdhd.body + (v1(mdhd) ? 20 : 12));
    const tk = tkhd.body + (v1(tkhd) ? 88 : 76);
    const width = Math.round(dv.getUint32(tk) / 65536), height = Math.round(dv.getUint32(tk + 4) / 65536);
    const st = children(stbl.body, stbl.end), get = (t: string) => st.find(b => b.type === t);
    const stsd = get('stsd')!, entries = children(stsd.body + 8, stsd.end).map(b => bytes.slice(b.start, b.end));
    const durations: number[] = [];
    const stts = get('stts')!;
    for (let i = 0, n = dv.getUint32(stts.body + 4); i < n; i++) { const c = dv.getUint32(stts.body + 8 + 8 * i), d = dv.getUint32(stts.body + 12 + 8 * i); for (let k = 0; k < c; k++) durations.push(d); }
    const stsz = get('stsz')!, fixed = dv.getUint32(stsz.body + 4), count = dv.getUint32(stsz.body + 8);
    const sizes = Array.from({ length: count }, (_, i) => fixed || dv.getUint32(stsz.body + 12 + 4 * i));
    const cts: number[] = [];
    const ctts = get('ctts');
    if (ctts) for (let i = 0, n = dv.getUint32(ctts.body + 4); i < n; i++) { const c = dv.getUint32(ctts.body + 8 + 8 * i), v = v1(ctts) ? dv.getInt32(ctts.body + 12 + 8 * i) : dv.getUint32(ctts.body + 12 + 8 * i); for (let k = 0; k < c; k++) cts.push(v); }
    const stss = get('stss'), keys = stss ? new Set(Array.from({ length: dv.getUint32(stss.body + 4) }, (_, i) => dv.getUint32(stss.body + 8 + 4 * i) - 1)) : null;
    const stco = get('stco') ?? get('co64')!, wide = stco.type === 'co64', nChunks = dv.getUint32(stco.body + 4);
    const chunkOffset = (i: number) => wide ? Number(dv.getBigUint64(stco.body + 8 + 8 * i)) : dv.getUint32(stco.body + 8 + 4 * i);
    const stsc = get('stsc')!, rows = Array.from({ length: dv.getUint32(stsc.body + 4) }, (_, i) => [0, 4, 8].map(k => dv.getUint32(stsc.body + 8 + 12 * i + k)));
    const samples: Mp4Sample[] = [];
    let i = 0;
    for (let r = 0; r < rows.length; r++) {
      const [first, per, entry] = rows[r], last = r + 1 < rows.length ? rows[r + 1][0] - 1 : nChunks;
      for (let c = first; c <= last && i < count; c++) {
        let o = chunkOffset(c - 1);
        for (let k = 0; k < per && i < count; k++, i++) {
          samples.push({ data: bytes.subarray(o, o + sizes[i]), key: keys ? keys.has(i) : true, duration: durations[i] ?? durations[durations.length - 1] ?? 0, cts: cts[i] ?? 0, entry: entry - 1 });
          o += sizes[i];
        }
      }
    }
    let skip = 0;
    const elst = find(kids, 'edts', 'elst');
    if (elst) {
      const n = dv.getUint32(elst.body + 4), size = v1(elst) ? 20 : 12;
      for (let e = 0; e < n; e++) {
        const at = elst.body + 8 + e * size, media = v1(elst) ? Number(dv.getBigInt64(at + 8)) : dv.getInt32(at + 4);
        if (media >= 0) { skip = Math.round(media * timescale / dv.getUint32(mdhd.body + (v1(mdhd) ? 20 : 12))); break; }
      }
    }
    tracks.push({ kind: handler === 'vide' ? 'video' : 'audio', timescale, width, height, entries, samples, skip });
  }
  return tracks;
}

/** An MP4 of one video track cut at key frames into pieces of at most `maxSeconds` (as equal as the key frames
 *  allow), each a playable MP4, with its length in seconds. */
export function splitMp4(bytes: Uint8Array, maxSeconds: number): { bytes: Uint8Array; seconds: number }[] {
  const video = readMp4(bytes).find(t => t.kind === 'video');
  if (!video) throw new Error('No video track');
  const starts = [0], time: number[] = [];
  let t = 0;
  for (const s of video.samples) { time.push(t); t += s.duration; }
  const total = t, pieces = Math.max(1, Math.ceil(total / (maxSeconds * video.timescale)));
  const keys = video.samples.flatMap((s, i) => s.key ? [i] : []);
  for (let p = 1; p < pieces; p++) {
    const want = total * p / pieces;
    // The key frame nearest the even split that keeps every piece within the limit.
    const ok = keys.filter(k => k > starts[starts.length - 1] && time[k] - time[starts[starts.length - 1]] <= maxSeconds * video.timescale);
    if (!ok.length) break;
    starts.push(ok.reduce((a, b) => Math.abs(time[b] - want) < Math.abs(time[a] - want) ? b : a));
  }
  return starts.map((first, p) => {
    const samples = video.samples.slice(first, starts[p + 1] ?? video.samples.length).map(s => ({ ...s, chunk: 0 }));
    const seconds = samples.reduce((n, s) => n + s.duration, 0) / video.timescale;
    return { bytes: writeMp4([{ ...video, skip: 0, samples }]), seconds };
  });
}

/** About `seconds` of an MP4's picture from `from` (s) as a playable MP4: from the key frame at or before `from`
 *  up to the key frame nearest the wanted end, never longer than `maxSeconds` (or to the end of the video). */
export function cutMp4(bytes: Uint8Array, from: number, seconds: number, maxSeconds = 15): { bytes: Uint8Array; seconds: number } {
  const video = readMp4(bytes).find(t => t.kind === 'video');
  if (!video) throw new Error('No video track');
  const time: number[] = [];
  let t = 0;
  for (const s of video.samples) { time.push(t / video.timescale); t += s.duration; }
  const total = t / video.timescale, keys = video.samples.flatMap((s, i) => s.key ? [i] : []);
  const first = keys.filter(k => time[k] <= from + 1e-6).pop() ?? 0;
  const want = time[first] + seconds, limit = time[first] + maxSeconds + 1e-6;
  let end = video.samples.length;
  if (want < total - 1e-6 || total - time[first] > limit - time[first]) {
    const ok = keys.filter(k => k > first && time[k] <= limit);
    end = ok.length ? ok.reduce((a, b) => Math.abs(time[b] - want) < Math.abs(time[a] - want) ? b : a) : video.samples.length;
  }
  const samples = video.samples.slice(first, end).map(s => ({ ...s, chunk: 0 }));
  return { bytes: writeMp4([{ ...video, skip: 0, samples }]), seconds: samples.reduce((n, s) => n + s.duration, 0) / video.timescale };
}

/** MP4s one after another as one MP4: their video tracks joined, and their sound if every piece has sound. */
export function concatMp4(files: Uint8Array[]): Uint8Array {
  const parsed = files.map(readMp4), out: Mp4TrackData[] = [];
  for (const kind of ['video', 'audio'] as const) {
    const parts = parsed.map(p => p.find(t => t.kind === kind));
    if (parts.some(p => !p)) continue;
    const first = parts[0]!, entries: Uint8Array[] = [], samples: Mp4Sample[] = [];
    const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
    parts.forEach((t, clip) => {
      const k = first.timescale / t!.timescale;
      const map = t!.entries.map(e => { const i = entries.findIndex(x => same(x, e)); return i >= 0 ? i : entries.push(e) - 1; });
      for (const s of t!.samples) samples.push({ ...s, duration: Math.round(s.duration * k), cts: Math.round((s.cts ?? 0) * k), entry: map[s.entry ?? 0], chunk: clip });
    });
    out.push({ ...first, entries, samples });
  }
  if (!out.length) throw new Error('Nothing to join');
  return writeMp4(out);
}

// ---------------------------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------------------------

export interface VideoWriter {
  /** 'mp4' or 'webm'. */ readonly kind: 'mp4' | 'webm';
  /** Add the canvas as it is now, as frame `index`. */
  add(canvas: HTMLCanvasElement, index: number): Promise<void>;
  finish(): Promise<Blob>;
  cancel(): void;
}

const CODECS = ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.42001f'];
/** Above 1080p, H.264 needs level 5 or more. */
const CODECS_LARGE = ['avc1.640033', 'avc1.640032', 'avc1.4d0032'];

/** The best way this browser can make a video of this size: an H.264 MP4 if it can, else WebM, else null. */
export async function videoWriter(width: number, height: number, fps: number): Promise<VideoWriter | null> {
  const large = width * height > 1920 * 1088;
  const bitrate = large ? 18_000_000 : width * height >= 1920 * 1080 ? 12_000_000 : 6_000_000;
  if (typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined') {
    for (const codec of large ? CODECS_LARGE : CODECS) {
      const config: VideoEncoderConfig = { codec, width, height, bitrate, framerate: fps, avc: { format: 'avc' }, latencyMode: 'quality' };
      try {
        if ((await VideoEncoder.isConfigSupported(config)).supported) return mp4Writer(config, fps);
      } catch { /* try the next */ }
    }
  }
  if (typeof MediaRecorder !== 'undefined') {
    const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
    if (type) return webmWriter(type, fps, bitrate);
  }
  return null;
}

function mp4Writer(config: VideoEncoderConfig, fps: number): VideoWriter {
  const timescale = 90000, frameTicks = Math.round(timescale / fps), us = 1e6 / fps;
  const samples: Mp4Sample[] = [];
  let avcC: Uint8Array | null = null, error: unknown = null;
  const encoder = new VideoEncoder({
    output(chunk, meta) {
      const desc = meta?.decoderConfig?.description;
      if (desc && !avcC) avcC = desc instanceof ArrayBuffer ? new Uint8Array(desc.slice(0)) : new Uint8Array((desc as ArrayBufferView).buffer.slice(0));
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: chunk.type === 'key', duration: frameTicks });
    },
    error(e) { error = e; },
  });
  encoder.configure(config);
  return {
    kind: 'mp4',
    async add(canvas, index) {
      if (error) throw error;
      // Keep the queue short so memory stays small.
      while (encoder.encodeQueueSize > 4) await new Promise(r => setTimeout(r, 2));
      const frame = new VideoFrame(canvas, { timestamp: Math.round(index * us), duration: Math.round(us) });
      encoder.encode(frame, { keyFrame: index % (fps * 2) === 0 });
      frame.close();
    },
    async finish() {
      await encoder.flush();
      encoder.close();
      if (error) throw error;
      if (!avcC) throw new Error('The encoder gave no stream description');
      const bytes = muxMp4({ width: config.width, height: config.height, timescale, avcC, samples });
      return new Blob([bytes as BlobPart], { type: 'video/mp4' });
    },
    cancel() { try { encoder.close(); } catch { /* closed */ } },
  };
}

/** Recording the canvas: frames are shown for their real time, so this takes as long as the video. */
function webmWriter(type: string, fps: number, bitrate: number): VideoWriter {
  let recorder: MediaRecorder | null = null, track: CanvasCaptureMediaStreamTrack | null = null;
  const parts: Blob[] = [];
  let next = 0;
  return {
    kind: 'webm',
    async add(canvas) {
      if (!recorder) {
        const stream = canvas.captureStream(0);
        track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
        recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: bitrate });
        recorder.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
        recorder.start(1000);
        next = performance.now();
      }
      track!.requestFrame();
      next += 1000 / fps;
      const wait = next - performance.now();
      if (wait > 0) await new Promise(r => setTimeout(r, wait));
    },
    finish() {
      return new Promise<Blob>((resolve) => {
        if (!recorder) { resolve(new Blob([], { type: 'video/webm' })); return; }
        recorder.onstop = () => resolve(new Blob(parts, { type: 'video/webm' }));
        recorder.stop();
      });
    },
    cancel() { try { recorder?.stop(); } catch { /* stopped */ } },
  };
}

/** An MP4's picture again, smaller: scaled down to fit `width` × `height` and encoded at about `bitrate`, a key
 *  frame every 2 s, each frame keeping its time. For sending pieces to the AI video service, which makes 720p
 *  anyway and fails on large uploads (a 14 s piece of 1080p is about 20 MB). Unchanged when it is already that
 *  small, or when this browser cannot decode and encode H.264. */
export async function shrinkMp4(bytes: Uint8Array, width = 1280, height = 720, bitrate = 3_000_000): Promise<Uint8Array> {
  if (typeof VideoDecoder === 'undefined' || typeof VideoEncoder === 'undefined' || typeof OffscreenCanvas === 'undefined') return bytes;
  const video = readMp4(bytes).find(t => t.kind === 'video');
  if (!video) throw new Error('No video track');
  const seconds = video.samples.reduce((n, s) => n + s.duration, 0) / video.timescale;
  const scale = Math.min(1, width / video.width, height / video.height);
  if (scale === 1 && bytes.length * 8 / Math.max(seconds, 0.1) <= bitrate * 1.3) return bytes;
  const entry = video.entries[0], at = entry.findIndex((_, i) => entry[i] === 0x61 && entry[i + 1] === 0x76 && entry[i + 2] === 0x63 && entry[i + 3] === 0x43);
  if (at < 4) return bytes;
  const size = new DataView(entry.buffer, entry.byteOffset).getUint32(at - 4), avcC = entry.slice(at + 4, at - 4 + size);
  const hex = (n: number) => n.toString(16).padStart(2, '0');
  const decoderConfig: VideoDecoderConfig = { codec: `avc1.${hex(avcC[1])}${hex(avcC[2])}${hex(avcC[3])}`, description: avcC, codedWidth: video.width, codedHeight: video.height };
  try { if (!(await VideoDecoder.isConfigSupported(decoderConfig)).supported) return bytes; } catch { return bytes; }
  const w = Math.round(video.width * scale / 2) * 2, h = Math.round(video.height * scale / 2) * 2;
  let config: VideoEncoderConfig | null = null;
  for (const codec of CODECS) {
    const c: VideoEncoderConfig = { codec, width: w, height: h, bitrate, framerate: Math.round(video.samples.length / Math.max(seconds, 0.1)), avc: { format: 'avc' }, latencyMode: 'quality' };
    try { if ((await VideoEncoder.isConfigSupported(c)).supported) { config = c; break; } } catch { /* try the next */ }
  }
  if (!config) return bytes;

  const timescale = 90000, durations = video.samples.map(s => Math.round(s.duration * timescale / video.timescale));
  const keyEvery = Math.max(1, Math.round(2 * video.samples.length / Math.max(seconds, 0.1)));
  const canvas = new OffscreenCanvas(w, h), ctx = canvas.getContext('2d')!;
  const samples: Mp4Sample[] = [];
  let outAvcC: Uint8Array | null = null, error: unknown = null, n = 0;
  const encoder = new VideoEncoder({
    output(chunk, meta) {
      const desc = meta?.decoderConfig?.description;
      if (desc && !outAvcC) outAvcC = desc instanceof ArrayBuffer ? new Uint8Array(desc.slice(0)) : new Uint8Array((desc as ArrayBufferView).buffer.slice(0));
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: chunk.type === 'key', duration: durations[samples.length] ?? durations[durations.length - 1] });
    },
    error(e) { error = e; },
  });
  encoder.configure(config);
  const decoder = new VideoDecoder({
    output(frame) {
      ctx.drawImage(frame, 0, 0, w, h);
      const out = new VideoFrame(canvas, { timestamp: frame.timestamp, duration: frame.duration ?? undefined });
      encoder.encode(out, { keyFrame: n % keyEvery === 0 });
      n++;
      out.close(); frame.close();
    },
    error(e) { error = e; },
  });
  decoder.configure(decoderConfig);
  let t = 0;
  for (const s of video.samples) {
    if (error) break;
    const us = Math.round(t * 1e6 / video.timescale), dur = Math.round(s.duration * 1e6 / video.timescale);
    decoder.decode(new EncodedVideoChunk({ type: s.key ? 'key' : 'delta', timestamp: us, duration: dur, data: s.data }));
    t += s.duration;
    while (decoder.decodeQueueSize > 8 || encoder.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 2));
  }
  await decoder.flush(); decoder.close();
  await encoder.flush(); encoder.close();
  if (error) throw error;
  if (!outAvcC) throw new Error('The encoder gave no stream description');
  return muxMp4({ width: w, height: h, timescale, avcC: outAvcC, samples });
}
