/**
 * Background music for the walkthrough video: a quiet instrumental piece (soft pad, electric-piano arpeggio,
 * bass, and later a light beat), made in the browser for the video's exact length. It fades in and out with
 * the picture. It is written here, note by note, so it has no licence and needs no file. It is encoded as AAC
 * and laid under the video as one continuous track, also under the realistic (AI) version, whose pieces
 * would otherwise each bring their own sound.
 */
import { readMp4, writeMp4, type Mp4Sample, type Mp4TrackData } from './walkthroughVideo';

export const MUSIC_RATE = 48000;
const BEAT = 60 / 80;               // 80 beats a minute
const CHORD = BEAT * 8;             // two bars of 4/4 per chord
/** Bass note and the chord above it (MIDI numbers): D major 9, B minor 9, G major 9, A sus 2. */
const CHORDS: [number, number[]][] = [
  [38, [54, 57, 61, 64]],
  [35, [50, 54, 57, 61]],
  [43, [54, 57, 59, 62]],
  [45, [52, 57, 59, 64]],
];
/** Arpeggio: [eighth within the chord, chord tone] (two bars, sixteen eighths). */
const ARP: [number, number][] = [[0, 0], [3, 2], [4, 1], [6, 3], [8, 2], [11, 1], [12, 3], [14, 2]];
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** A small fixed random sequence, so the same tour always gets the same music. */
function rng(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
}

/** The piece, `seconds` long, as stereo samples. Fades in over `fadeIn` and out over `fadeOut`. */
export async function composeMusic(seconds: number, fadeIn = 2, fadeOut = 4): Promise<AudioBuffer> {
  const length = Math.max(1, Math.ceil(seconds * MUSIC_RATE));
  const ctx = new OfflineAudioContext(2, length, MUSIC_RATE);
  const random = rng(7);

  const master = ctx.createGain();
  master.gain.setValueAtTime(0, 0);
  master.gain.linearRampToValueAtTime(0.9, Math.min(fadeIn, seconds / 3));
  master.gain.setValueAtTime(0.9, Math.max(0, seconds - fadeOut));
  master.gain.linearRampToValueAtTime(0, seconds);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18; comp.ratio.value = 3; comp.attack.value = 0.02; comp.release.value = 0.3;
  master.connect(comp).connect(ctx.destination);

  // A room: two seconds of decaying noise, a little different in each ear.
  const verb = ctx.createConvolver();
  const ir = ctx.createBuffer(2, Math.round(MUSIC_RATE * 2.4), MUSIC_RATE);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] = (random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
  }
  verb.buffer = ir;
  const wet = ctx.createGain(); wet.gain.value = 0.32;
  verb.connect(wet).connect(master);

  const pad = ctx.createBiquadFilter(); pad.type = 'lowpass'; pad.frequency.value = 1300; pad.Q.value = 0.3;
  pad.connect(master); pad.connect(verb);
  const keys = ctx.createGain(); keys.gain.value = 1;
  const keysPan = ctx.createStereoPanner(); keysPan.pan.value = 0.15;
  keys.connect(keysPan); keysPan.connect(master); keysPan.connect(verb);

  const chords = Math.ceil(seconds / CHORD);
  // The beat comes in after the first two chords and leaves before the last eight seconds.
  const beatFrom = CHORD * 2, beatTo = seconds - 8;
  for (let n = 0; n < chords; n++) {
    const t0 = n * CHORD, [bass, notes] = CHORDS[n % CHORDS.length];

    // Pad: each chord tone as two slightly detuned soft voices, swelling in and crossfading into the next.
    for (const note of notes) {
      for (const detune of [-5, 5]) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'triangle'; o.frequency.value = hz(note); o.detune.value = detune;
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(0.03, t0 + 1.6);
        g.gain.setValueAtTime(0.03, t0 + CHORD - 0.4);
        g.gain.linearRampToValueAtTime(0, t0 + CHORD + 1.6);
        o.connect(g).connect(pad);
        o.start(t0); o.stop(t0 + CHORD + 1.7);
      }
    }

    // Bass: a round low note on the first beat of each bar.
    for (const bar of [0, 4]) {
      const t = t0 + bar * BEAT, o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = hz(bass + 12);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.16, t + 0.04);
      g.gain.exponentialRampToValueAtTime(0.05, t + BEAT * 3);
      g.gain.linearRampToValueAtTime(0, t + BEAT * 4);
      o.connect(g).connect(master);
      o.start(t); o.stop(t + BEAT * 4 + 0.05);
    }

    // Electric piano: a bell-like tone (fundamental and two overtones) that dies away, an octave up.
    for (const [eighth, tone] of ARP) {
      const t = t0 + eighth * BEAT / 2;
      if (t >= seconds) break;
      const f = hz(notes[tone] + 12), vel = 0.045 + random() * 0.015;
      for (const [mult, level] of [[1, 1], [2, 0.28], [3.01, 0.08]]) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = f * mult;
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(vel * level, t + 0.006);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.9 / mult);
        o.connect(g).connect(keys);
        o.start(t); o.stop(t + 2 / mult);
      }
    }

    // Light beat: a soft low thump on beats 1 and 3, a quiet shaker on the off-beats.
    for (let b = 0; b < 8; b++) {
      const t = t0 + b * BEAT;
      if (t < beatFrom || t > beatTo) continue;
      if (b % 2 === 0) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.18);
        g.gain.setValueAtTime(0.22, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
        o.connect(g).connect(master);
        o.start(t); o.stop(t + 0.32);
      }
      const s = t + BEAT / 2, len = Math.round(MUSIC_RATE * 0.09), buf = ctx.createBuffer(1, len, MUSIC_RATE), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (random() * 2 - 1) * (1 - i / len) ** 2;
      const src = ctx.createBufferSource(), hp = ctx.createBiquadFilter(), g = ctx.createGain(), pan = ctx.createStereoPanner();
      src.buffer = buf; hp.type = 'highpass'; hp.frequency.value = 6500; g.gain.value = 0.05; pan.pan.value = -0.3;
      src.connect(hp).connect(g).connect(pan).connect(master);
      src.start(s);
    }
  }
  return ctx.startRendering();
}

// ---------------------------------------------------------------------------------------------
// AAC in MP4
// ---------------------------------------------------------------------------------------------

const SAMPLE_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
/** AAC-LC's AudioSpecificConfig, for when the encoder does not give one. */
export function audioSpecificConfig(sampleRate: number, channels: number): Uint8Array {
  const index = Math.max(0, SAMPLE_RATES.indexOf(sampleRate));
  return new Uint8Array([(2 << 3) | (index >> 1), ((index & 1) << 7) | (channels << 3)]);
}

const enc = new TextEncoder();
function box(type: string, ...parts: (Uint8Array | number[])[]): Uint8Array {
  const len = 8 + parts.reduce((n, p) => n + p.length, 0), out = new Uint8Array(len);
  new DataView(out.buffer).setUint32(0, len); out.set(enc.encode(type), 4);
  let o = 8;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number) => [(n >>> 8) & 255, n & 255];
const descriptor = (tag: number, ...parts: (Uint8Array | number[])[]) => {
  const body = parts.flatMap(p => Array.from(p));
  return [tag, body.length, ...body];
};

/** The mp4a sample entry (with its esds) for AAC of this rate, channels and AudioSpecificConfig. */
export function aacSampleEntry(sampleRate: number, channels: number, asc: Uint8Array, bitrate: number): Uint8Array {
  const decoderConfig = descriptor(0x04, [0x40, 0x15, 0, 0, 0], u32(bitrate), u32(bitrate), descriptor(0x05, asc));
  const es = descriptor(0x03, u16(1), [0], decoderConfig, descriptor(0x06, [0x02]));
  return box('mp4a', new Array(6).fill(0), u16(1), new Array(8).fill(0), u16(channels), u16(16), u16(0), u16(0), u32(sampleRate * 65536),
    box('esds', [0, 0, 0, 0], es));
}

/** The piece encoded as an AAC sound track, or null when this browser cannot encode AAC. */
export async function encodeMusic(buffer: AudioBuffer, bitrate = 160_000): Promise<Mp4TrackData | null> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return null;
  const channels = buffer.numberOfChannels, sampleRate = buffer.sampleRate;
  const config: AudioEncoderConfig = { codec: 'mp4a.40.2', sampleRate, numberOfChannels: channels, bitrate };
  try { if (!(await AudioEncoder.isConfigSupported(config)).supported) return null; } catch { return null; }
  const samples: Mp4Sample[] = [];
  let asc: Uint8Array | null = null, error: unknown = null;
  const encoder = new AudioEncoder({
    output(chunk, meta) {
      const desc = meta?.decoderConfig?.description;
      if (desc && !asc) asc = desc instanceof ArrayBuffer ? new Uint8Array(desc.slice(0)) : new Uint8Array((desc as ArrayBufferView).buffer.slice(0));
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: true, duration: Math.round((chunk.duration ?? 1024 * 1e6 / sampleRate) * sampleRate / 1e6) || 1024 });
    },
    error(e) { error = e; },
  });
  encoder.configure(config);
  const block = 4800;
  for (let at = 0; at < buffer.length; at += block) {
    const n = Math.min(block, buffer.length - at), planes = new Float32Array(n * channels);
    for (let c = 0; c < channels; c++) planes.set(buffer.getChannelData(c).subarray(at, at + n), c * n);
    const data = new AudioData({ format: 'f32-planar', sampleRate, numberOfFrames: n, numberOfChannels: channels, timestamp: Math.round(at * 1e6 / sampleRate), data: planes });
    encoder.encode(data);
    data.close();
    while (encoder.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 1));
  }
  await encoder.flush();
  encoder.close();
  if (error) throw error;
  const entry = aacSampleEntry(sampleRate, channels, asc ?? audioSpecificConfig(sampleRate, channels), bitrate);
  return { kind: 'audio', timescale: sampleRate, width: 0, height: 0, entries: [entry], samples };
}

/** The MP4 with its sound replaced by this track (cut to the picture's length), stored a second at a time
 *  beside the picture so it plays as it loads. */
export function withMusic(mp4: Uint8Array, music: Mp4TrackData): Uint8Array {
  const video = readMp4(mp4).find(t => t.kind === 'video');
  if (!video) throw new Error('No video track');
  const seconds = (video.samples.reduce((n, s) => n + s.duration, 0) - (video.skip ?? 0)) / video.timescale;
  const second = (track: Mp4TrackData, limit = Infinity) => {
    const out: Mp4Sample[] = [];
    let t = 0;
    for (const s of track.samples) {
      if (t / track.timescale >= limit) break;
      out.push({ ...s, chunk: Math.floor(t / track.timescale) });
      t += s.duration;
    }
    return out;
  };
  return writeMp4([
    { ...video, samples: second(video) },
    { ...music, skip: 0, samples: second(music, seconds) },
  ]);
}
