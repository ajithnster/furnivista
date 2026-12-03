/** Image-to-3D generation through a public Hugging Face Space (TRELLIS.2).
 * Unlike the local photo cut-out, this sends the photo to Hugging Face, so the
 * dialog asks first. The result is an ordinary GLB that then follows the
 * checked local import path (WebP conversion, floor-slab removal, admission). */
import type { Status } from '@gradio/client';

export const AI_SPACE = 'microsoft/TRELLIS.2';
export const AI_SPACE_URL = `https://huggingface.co/spaces/${AI_SPACE}`;
export const AI_PHOTO_FILE_LIMIT = 16 * 1024 * 1024;
const GLB_LIMIT = 16 * 1024 * 1024;
const TOKEN_KEY = 'openplan3d.huggingFaceToken';

/** What the dialog shows while a job runs. */
export type AiProgress =
  | { stage: 'connecting' | 'uploading' | 'generating' | 'exporting' | 'downloading' }
  | { stage: 'queued'; position?: number; eta?: number };

/** Messages the dialog localizes; anything else is shown as Hugging Face sent it. */
export const AI_ERRORS = {
  file: 'Choose a JPG, PNG or WebP photo up to 16 MiB.',
  token: 'Paste a Hugging Face access token that starts with hf_.',
  quota: 'Your Hugging Face GPU quota is used up for now. Try again later, or use a Hugging Face PRO account for more.',
  auth: 'Hugging Face did not accept this token. Check it and try again.',
  unavailable: 'The 3D generator on Hugging Face is unavailable right now. Try again later.',
  output: 'The generator did not return a 3D model. Try another photo.',
  size: 'The generated model is larger than 16 MiB. Try again or use a simpler photo.',
  canceled: 'Generation was canceled.',
} as const;

export function isHuggingFaceToken(value: string): value is `hf_${string}` {
  return /^hf_[A-Za-z0-9]{20,}$/.test(value);
}

/** The token lives only in this browser and is sent only to Hugging Face. */
export function savedToken(): string {
  try { return localStorage.getItem(TOKEN_KEY) ?? ''; } catch { return ''; }
}
export function rememberToken(token: string | null) {
  try { if (token) localStorage.setItem(TOKEN_KEY, token); else localStorage.removeItem(TOKEN_KEY); } catch { /* private mode */ }
}

/** Map Space and ZeroGPU failures onto messages a person can act on. */
export function explainAiError(error: unknown): string {
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error
    : (error as { message?: unknown })?.message ? String((error as { message: unknown }).message) : '';
  if (/aborted|cancel/i.test(text)) return AI_ERRORS.canceled;
  if (/quota|GPU duration|subscribe/i.test(text)) return AI_ERRORS.quota;
  if (/401|403|unauthori[sz]ed|invalid.*token|token.*invalid/i.test(text)) return AI_ERRORS.auth;
  if (/fetch|network|connect|sleep|paused|building|runtime_error|config_error|503|502/i.test(text) || !text) return AI_ERRORS.unavailable;
  return text;
}

type FileResult = { url?: string; path?: string; orig_name?: string } | null | undefined;

/** Generate a textured GLB from one furniture photo. */
export async function generateFurnitureGLB(photo: File, token: string, name: string,
  options: { signal?: AbortSignal; onProgress?: (progress: AiProgress) => void } = {}): Promise<File> {
  const { signal, onProgress } = options;
  if (!photo.size || photo.size > AI_PHOTO_FILE_LIMIT || !/^image\/(jpeg|png|webp)$/.test(photo.type)) throw new Error(AI_ERRORS.file);
  if (!isHuggingFaceToken(token)) throw new Error(AI_ERRORS.token);
  const abort = () => { if (signal?.aborted) throw new Error(AI_ERRORS.canceled); };
  abort();
  onProgress?.({ stage: 'connecting' });
  const { Client, handle_file } = await import('@gradio/client');
  let app: Awaited<ReturnType<typeof Client.connect>>;
  // Without 'status' the client yields only results, so a refused job (quota,
  // bad token) would end silently and look like an empty result.
  try { app = await Client.connect(AI_SPACE, { token, events: ['data', 'status'] }); }
  catch (error) {
    const reason = explainAiError(error);
    throw new Error(reason === AI_ERRORS.auth || reason === AI_ERRORS.quota ? reason : AI_ERRORS.unavailable);
  }
  try {
    abort();
    /** Run one endpoint, reporting queue position, and stop it when canceled. */
    const run = async (endpoint: string, data: Record<string, unknown>, stage: AiProgress['stage']) => {
      const job = app.submit(endpoint, data);
      const stop = () => { void job.cancel(); };
      signal?.addEventListener('abort', stop, { once: true });
      try {
        for await (const event of job) {
          abort();
          if (event.type === 'status') {
            const status = event as unknown as Status;
            if (status.stage === 'error') throw new Error(explainAiError(status.message ?? status.title ?? ''));
            if (status.stage === 'pending' && status.queue && status.position) onProgress?.({ stage: 'queued', position: status.position + 1, eta: status.eta });
            else if (status.stage === 'pending' || status.stage === 'generating') onProgress?.({ stage } as AiProgress);
          } else if (event.type === 'data') return (event as { data: unknown[] }).data;
        }
        abort();
        throw new Error(AI_ERRORS.output);
      } catch (error) { throw new Error(explainAiError(error)); }
      finally { signal?.removeEventListener('abort', stop); }
    };
    await run('/start_session', {}, 'connecting');
    onProgress?.({ stage: 'uploading' });
    const [prepared] = await run('/preprocess_image', { input: handle_file(photo) }, 'uploading');
    // 512 keeps the GPU request inside a free account's ZeroGPU allowance. The Space generates and exports
    // in one step (/generate_glb, since Dec 2026); older versions used /image_to_3d then /extract_glb.
    const settings = { seed: 0, resolution: '512', decimation_target: 100_000, texture_size: 1024 };
    let files: FileResult[];
    if (Object.keys((await app.view_api()).named_endpoints ?? {}).includes('/generate_glb')) {
      onProgress?.({ stage: 'generating' });
      files = await run('/generate_glb', { image: prepared, ...settings }, 'generating') as FileResult[];
    } else {
      await run('/image_to_3d', { image: prepared, seed: settings.seed, resolution: settings.resolution }, 'generating');
      files = await run('/extract_glb', { decimation_target: settings.decimation_target, texture_size: settings.texture_size }, 'exporting') as FileResult[];
    }
    const glb = files.find(file => /\.glb$/i.test(file?.path ?? file?.orig_name ?? file?.url ?? ''));
    if (!glb?.url) throw new Error(AI_ERRORS.output);
    onProgress?.({ stage: 'downloading' });
    const response = await fetch(glb.url, { headers: { Authorization: `Bearer ${token}` }, signal });
    if (!response.ok) throw new Error(AI_ERRORS.output);
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > GLB_LIMIT) throw new Error(AI_ERRORS.size);
    const safe = name.replace(/[^\w .-]+/g, '').trim().slice(0, 200) || 'AI furniture';
    return new File([bytes], `${safe}.glb`, { type: 'model/gltf-binary' });
  } catch (error) {
    if (signal?.aborted) throw new Error(AI_ERRORS.canceled);
    throw error instanceof Error && Object.values(AI_ERRORS).includes(error.message as never) ? error : new Error(explainAiError(error));
  } finally { app.close(); }
}
