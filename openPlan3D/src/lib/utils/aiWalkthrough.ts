/**
 * The realistic (AI) version of a walkthrough video: the plain video is cut into pieces of at most 15 s, each is
 * redone as real camera footage by the server's AI video service (PUBLIC_AI_VIDEO_ENDPOINT; the key stays
 * there), and the results are joined into one MP4 with sound. Without the endpoint the option is not offered.
 */
import { env } from '$env/dynamic/public';
import { concatMp4, cutMp4, shrinkMp4, splitMp4 } from './walkthroughVideo';
import type { TourPose } from './walkthroughTour';

export interface AiVideoService { enabled: boolean; pricePerSecond: number; maxSeconds: number; dailyLimit: number; spentToday: number;
  /** What the AI account may still spend (its key's own limit, less pieces under way); null when unlimited. */
  creditLeft?: number | null }
export interface AiPiece { seconds: number; status: string }

export const aiVideoEndpoint = () => (env.PUBLIC_AI_VIDEO_ENDPOINT ?? '').replace(/\/+$/, '');

/** What the service offers today, or null when there is none. */
export async function aiVideoService(): Promise<AiVideoService | null> {
  const base = aiVideoEndpoint();
  if (!base) return null;
  try {
    const r = await fetch(`${base}/`, { cache: 'no-store' });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

/** The pieces a video goes to the service in (the whole seconds billed for each). */
export function aiPieces(video: Uint8Array, maxSeconds = 15) {
  return splitMp4(video, maxSeconds).map(p => ({ ...p, billed: Math.min(maxSeconds, Math.max(3, Math.round(p.seconds))) }));
}

/** The most a preview may cost. */
export const PREVIEW_BUDGET = 2;
const PREVIEW_CLIP = 12;

/** Where the preview's two clips start (s): the camera coming down to the entrance and walking in, and the first
 *  workstation area (else the first area filmed, else the middle), not overlapping. */
export function previewStarts(poses: TourPose[], fps: number, clip = PREVIEW_CLIP): number[] {
  const total = poses.length / fps;
  if (total <= clip * 2 + 2) return [0];
  const level = poses.findIndex(p => p.eye <= 175 && !p.title);
  const a = Math.max(0, (level < 0 ? 0 : level / fps) - 4);
  const shown = (kind?: string) => poses.findIndex((p, i) => i / fps >= a + clip && p.captionAlpha > 0.5 && (!kind || p.captionKind === kind));
  let b = shown('workstations');
  if (b < 0) b = shown();
  let start = b < 0 ? total / 2 : b / fps - 2;
  start = Math.min(Math.max(start, a + clip), total - clip);
  return [a, start];
}

/** The preview's pieces: about 12 s from each start, cut at key frames. */
export function previewPieces(video: Uint8Array, starts: number[], maxSeconds = 15) {
  const clip = starts.length > 1 ? PREVIEW_CLIP : Math.min(maxSeconds, 2 * PREVIEW_CLIP);
  return starts.map(s => cutMp4(video, s, clip, maxSeconds)).map(p => ({ ...p, billed: Math.min(maxSeconds, Math.max(3, Math.round(p.seconds))) }));
}

class ServiceError extends Error {}
async function json(r: Response) {
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new ServiceError(typeof body.error === 'string' ? body.error : `The video service answered ${r.status}.`);
  return body;
}

/** Make the realistic version of these pieces (the whole video's, or a preview's): every piece at once,
 *  reporting each piece's state; the joined MP4 and what this run cost. A piece that fails is tried once more.
 *  `kept` holds finished pieces by number and is filled as pieces finish, also when the run fails, so trying
 *  again with the same `kept` makes (and pays for) only the missing ones. */
export async function makeRealistic(pieces: { bytes: Uint8Array; billed: number }[], onProgress: (pieces: AiPiece[]) => void, signal: AbortSignal,
  kept: (Uint8Array | undefined)[] = []): Promise<{ blob: Blob; cost: number }> {
  const base = aiVideoEndpoint();
  const state: AiPiece[] = pieces.map((p, i) => ({ seconds: p.billed, status: kept[i] ? 'completed' : 'sending' }));
  const report = () => onProgress(state.map(s => ({ ...s })));
  report();
  const wait = (ms: number) => new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException('Cancelled', 'AbortError')); return; }
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Cancelled', 'AbortError')); }, { once: true });
  });
  const submit = async (i: number) => {
    // At 720p and a modest bitrate: the model makes 720p, and large uploads are slow.
    const body = await shrinkMp4(pieces[i].bytes);
    const r = await fetch(`${base}/jobs?seconds=${pieces[i].billed}`, { method: 'POST', body: body as BlobPart as BodyInit, headers: { 'Content-Type': 'video/mp4' }, signal });
    const id: string = (await json(r)).id;
    state[i].status = 'pending'; report();
    return id;
  };
  // Sent one after another (each is several MB), made at the same time.
  const todo = pieces.map((_, i) => i).filter(i => !kept[i]);
  const ids = new Map<number, string>();
  for (const i of todo) ids.set(i, await submit(i));
  let cost = 0;
  const outcomes = await Promise.allSettled(todo.map(async i => {
    let id = ids.get(i)!, retried = false;
    for (;;) {
      await wait(10_000);
      const s = await json(await fetch(`${base}/jobs/${id}`, { cache: 'no-store', signal }));
      if (['failed', 'cancelled', 'expired'].includes(s.status)) {
        if (retried) { state[i].status = 'failed'; report(); throw new ServiceError(s.error ?? 'The video service could not make a piece.'); }
        retried = true; state[i].status = 'retrying'; report();
        id = await submit(i);
        continue;
      }
      state[i].status = s.status; report();
      if (s.status === 'completed') {
        const r = await fetch(`${base}/jobs/${id}/video`, { signal });
        if (!r.ok) throw new ServiceError('A finished piece could not be fetched.');
        kept[i] = new Uint8Array(await r.arrayBuffer());
        cost += s.cost ?? 0;
        return;
      }
    }
  }));
  const failed = outcomes.find(o => o.status === 'rejected') as PromiseRejectedResult | undefined;
  if (failed) throw failed.reason;
  return { blob: new Blob([concatMp4(kept as Uint8Array[]) as BlobPart], { type: 'video/mp4' }), cost };
}

export { ServiceError };
