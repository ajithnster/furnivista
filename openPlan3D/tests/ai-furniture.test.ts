import { it, expect, vi, beforeEach } from 'vitest';

const calls: { endpoint: string; data: unknown }[] = [];
let script: Record<string, unknown[]> = {};
const connect = vi.fn();
vi.mock('@gradio/client', () => ({
  handle_file: (file: unknown) => ({ handled: file }),
  Client: { connect: (...args: unknown[]) => connect(...args) },
}));

function job(events: unknown[]) {
  return { cancel: vi.fn(async () => {}), async *[Symbol.asyncIterator]() { for (const event of events) yield event; } };
}
const data = (value: unknown[]) => [{ type: 'status', stage: 'generating', queue: true }, { type: 'data', data: value }];
const token = 'hf_' + 'a'.repeat(30);
const photo = () => new File([new Uint8Array([1, 2, 3])], 'Brown sofa.jpg', { type: 'image/jpeg' });

beforeEach(() => {
  calls.length = 0;
  script = {
    '/start_session': data([]),
    '/preprocess_image': [{ type: 'status', stage: 'pending', queue: true, position: 2 }, ...data([{ path: '/tmp/pre.png' }])],
    '/image_to_3d': data(['ok']),
    '/extract_glb': data([{ path: '/tmp/out.mp4', url: 'https://x/out.mp4' }, { path: '/tmp/sample.glb', url: 'https://x/sample.glb' }]),
  };
  connect.mockReset().mockImplementation(async () => ({
    submit: (endpoint: string, value: unknown) => { calls.push({ endpoint, data: value }); return job(script[endpoint]); },
    close: vi.fn(),
  }));
});

it('runs the TRELLIS.2 pipeline with the token and returns the downloaded GLB', async () => {
  const fetch = vi.fn(async () => new Response(new Uint8Array([0x67, 0x6c, 0x54, 0x46])));
  vi.stubGlobal('fetch', fetch);
  const { generateFurnitureGLB, AI_SPACE } = await import('$lib/services/aiFurniture');
  const stages: unknown[] = [];
  const file = await generateFurnitureGLB(photo(), token, 'Brown sofa', { onProgress: p => stages.push(p) });
  expect(connect).toHaveBeenCalledWith(AI_SPACE, { token, events: ['data', 'status'] });
  expect(calls.map(call => call.endpoint)).toEqual(['/start_session', '/preprocess_image', '/image_to_3d', '/extract_glb']);
  expect(calls[2].data).toMatchObject({ image: { path: '/tmp/pre.png' }, resolution: '512' });
  expect(fetch).toHaveBeenCalledWith('https://x/sample.glb', expect.objectContaining({ headers: { Authorization: `Bearer ${token}` } }));
  expect(file.name).toBe('Brown sofa.glb');
  expect(file.type).toBe('model/gltf-binary');
  expect(file.size).toBe(4);
  expect(stages).toContainEqual({ stage: 'queued', position: 3, eta: undefined });
  expect(stages).toContainEqual({ stage: 'generating' });
});

it('rejects bad input before contacting Hugging Face', async () => {
  const { generateFurnitureGLB, AI_ERRORS } = await import('$lib/services/aiFurniture');
  await expect(generateFurnitureGLB(photo(), 'not-a-token', 'x')).rejects.toThrow(AI_ERRORS.token);
  await expect(generateFurnitureGLB(new File(['x'], 'a.gif', { type: 'image/gif' }), token, 'x')).rejects.toThrow(AI_ERRORS.file);
  expect(connect).not.toHaveBeenCalled();
});

it('explains quota, token and outage failures', async () => {
  const { generateFurnitureGLB, AI_ERRORS, explainAiError } = await import('$lib/services/aiFurniture');
  script['/image_to_3d'] = [{ type: 'status', stage: 'error', queue: true, title: 'ZeroGPU quota exceeded',
    message: 'You have exceeded your free ZeroGPU quota (120s requested vs. 0s left). Try again in 0:00:00.' }];
  await expect(generateFurnitureGLB(photo(), token, 'x')).rejects.toThrow(AI_ERRORS.quota);
  expect(explainAiError(new Error('401 Unauthorized'))).toBe(AI_ERRORS.auth);
  connect.mockRejectedValueOnce(new Error('Could not resolve app config'));
  await expect(generateFurnitureGLB(photo(), token, 'x')).rejects.toThrow(AI_ERRORS.unavailable);
  script['/image_to_3d'] = data(['ok']);
  script['/extract_glb'] = data([{ path: '/tmp/out.mp4', url: 'https://x/out.mp4' }]);
  await expect(generateFurnitureGLB(photo(), token, 'x')).rejects.toThrow(AI_ERRORS.output);
});

it('stops when canceled', async () => {
  const { generateFurnitureGLB, AI_ERRORS } = await import('$lib/services/aiFurniture');
  const controller = new AbortController();
  const run = generateFurnitureGLB(photo(), token, 'x', { signal: controller.signal, onProgress: p => { if (p.stage === 'uploading') controller.abort(); } });
  await expect(run).rejects.toThrow(AI_ERRORS.canceled);
  expect(calls.map(call => call.endpoint)).not.toContain('/image_to_3d');
});
