/**
 * The realistic (AI) version of a walkthrough video: the plain video is cut into pieces of at most 15 s, each is
 * redone as real camera footage by the server's AI video service (PUBLIC_AI_VIDEO_ENDPOINT; the key stays
 * there), and the results are joined into one MP4 with sound. Without the endpoint the option is not offered.
 */
import { env } from '$env/dynamic/public';
import { concatMp4, splitMp4 } from './walkthroughVideo';

export interface AiVideoService { enabled: boolean; pricePerSecond: number; maxSeconds: number; dailyLimit: number; spentToday: number }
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

class ServiceError extends Error {}
async function json(r: Response) {
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new ServiceError(typeof body.error === 'string' ? body.error : `The video service answered ${r.status}.`);
  return body;
}

/** Make the realistic version: every piece at once, reporting each piece's state; the joined MP4 and its cost. */
export async function makeRealistic(video: Uint8Array, onProgress: (pieces: AiPiece[]) => void, signal: AbortSignal): Promise<{ blob: Blob; cost: number }> {
  const base = aiVideoEndpoint(), pieces = aiPieces(video);
  const state: AiPiece[] = pieces.map(p => ({ seconds: p.billed, status: 'sending' }));
  const report = () => onProgress(state.map(s => ({ ...s })));
  report();
  const wait = (ms: number) => new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Cancelled', 'AbortError')); }, { once: true });
  });
  // Sent one after another (each is several MB), made at the same time.
  const ids: string[] = [];
  for (let i = 0; i < pieces.length; i++) {
    const r = await fetch(`${base}/jobs?seconds=${pieces[i].billed}`, { method: 'POST', body: pieces[i].bytes as BlobPart as BodyInit, headers: { 'Content-Type': 'video/mp4' }, signal });
    ids.push((await json(r)).id);
    state[i].status = 'pending'; report();
  }
  let cost = 0;
  const results: Uint8Array[] = [];
  await Promise.all(ids.map(async (id, i) => {
    for (;;) {
      await wait(10_000);
      const s = await json(await fetch(`${base}/jobs/${id}`, { cache: 'no-store', signal }));
      state[i].status = s.status; report();
      if (s.status === 'completed') {
        const r = await fetch(`${base}/jobs/${id}/video`, { signal });
        if (!r.ok) throw new ServiceError('A finished piece could not be fetched.');
        results[i] = new Uint8Array(await r.arrayBuffer());
        cost += s.cost ?? 0;
        return;
      }
      if (['failed', 'cancelled', 'expired'].includes(s.status)) throw new ServiceError(s.error ?? 'The video service could not make a piece.');
    }
  }));
  return { blob: new Blob([concatMp4(results) as BlobPart], { type: 'video/mp4' }), cost };
}

export { ServiceError };
