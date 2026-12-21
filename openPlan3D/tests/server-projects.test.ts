import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createServerStore } from '$lib/services/serverProjects';
import { ProjectConflictError, type DataStore } from '$lib/services/datastore';
import { createDefaultProject } from '$lib/stores/project';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { roomProject } from './fixtures/project';
import { webToNative } from '$lib/utils/projectPackageBridge';

/** An in-memory stand-in for server/officein_catalog.py's /projects API. */
function fakeServer() {
  const projects = new Map<string, { rev: number; data: string; deleted: boolean; thumb?: string }>();
  const assets = new Map<string, string>();
  const calls: { method: string; path: string; size: number }[] = [];
  const reply = (status: number, body: unknown) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  const fetch = vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET', path = input.replace('/api/projects', '') || '/';
    const body = typeof init?.body === 'string' ? init.body : '';
    calls.push({ method, path, size: body.length });
    let m: RegExpMatchArray | null;
    if (method === 'GET' && path === '/') return reply(200, [...projects].filter(([, p]) => !p.deleted).map(([id, p]) => ({ id, name: JSON.parse(p.data).name, updatedAt: JSON.parse(p.data).updatedAt, rev: p.rev })));
    if (method === 'GET' && path === '/thumbnails') return reply(200, Object.fromEntries([...projects].filter(([, p]) => p.thumb).map(([id, p]) => [id, p.thumb])));
    if (method === 'POST' && path === '/assets/check') return reply(200, { missing: JSON.parse(body).hashes.filter((h: string) => !assets.has(h)) });
    if (method === 'POST' && path === '/assets') {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
      const hash = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
      assets.set(hash, body);
      return reply(200, { hash });
    }
    if ((m = path.match(/^\/assets\/(\w+)$/))) return assets.has(m[1]) ? reply(200, assets.get(m[1])!) : reply(404, {});
    if ((m = path.match(/^\/([^/?]+)\/rev$/))) {
      const p = projects.get(decodeURIComponent(m[1]));
      return reply(200, { rev: p && !p.deleted ? p.rev : null, deleted: !!p?.deleted });
    }
    if ((m = path.match(/^\/([^/?]+)\/thumbnail$/))) {
      const p = projects.get(decodeURIComponent(m[1]))!; const b = JSON.parse(body);
      if (p.rev === b.rev) p.thumb = b.dataUrl;
      return reply(200, { ok: true });
    }
    if ((m = path.match(/^\/([^/?]+)(?:\?rev=(\d+))?$/))) {
      const id = decodeURIComponent(m[1]), p = projects.get(id);
      if (method === 'GET') return !p ? reply(404, {}) : p.deleted ? reply(410, {}) : reply(200, `{"rev":${p.rev},"project":${p.data}}`);
      if (method === 'DELETE') {
        if (!p || p.deleted) return reply(404, {});
        if (m[2] && Number(m[2]) !== p.rev) return reply(409, {});
        p.deleted = true; return reply(200, {});
      }
      const b = JSON.parse(body), current = p && !p.deleted ? p.rev : null;
      if (p?.deleted || current !== b.rev) return reply(409, { error: 'conflict' });
      for (const [, hash] of JSON.stringify(b.project).matchAll(/"opasset:(\w+)"/g)) if (!assets.has(hash)) return reply(400, { error: 'missing asset' });
      projects.set(id, { rev: (current ?? 0) + 1, data: JSON.stringify(b.project), deleted: false });
      return reply(200, { rev: (current ?? 0) + 1 });
    }
    return reply(404, {});
  });
  return { projects, assets, calls, fetch };
}

const emptyBrowser = (): DataStore => ({
  has: async () => false, assertCurrent: async () => {}, saveCopy: async p => p, save: async () => {}, load: async () => null,
  list: async () => [], delete: async () => {}, duplicate: async () => null, saveThumbnail: async () => {},
  getThumbnail: async () => null, getThumbnails: async () => ({}),
});

describe('server project library', () => {
  let server: ReturnType<typeof fakeServer>;
  beforeEach(() => {
    server = fakeServer();
    vi.stubGlobal('fetch', server.fetch);
    const items = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v),
      removeItem: (k: string) => void items.delete(k), key: () => null, length: 0 });
    vi.stubGlobal('indexedDB', {});
  });

  it('saves, lists and loads a plan, sending a large image once as an asset', async () => {
    const store = createServerStore('/api/projects', emptyBrowser());
    const project = createDefaultProject('Shared plan');
    const image = 'data:image/png;base64,' + 'A'.repeat(200_000);
    project.floors[0].backgroundImage = { dataUrl: image, position: { x: 0, y: 0 }, scale: 1, opacity: 0.35, rotation: 0, locked: true };
    expect(await store.load(project.id)).toBeNull();
    await store.save(project);
    project.name = 'Shared plan, edited';
    await store.save(project);
    expect(server.assets.size).toBe(1);
    expect(server.calls.filter(c => c.method === 'POST' && c.path === '/assets')).toHaveLength(1);
    expect(Math.max(...server.calls.filter(c => c.method === 'PUT').map(c => c.size))).toBeLessThan(50_000);
    expect(await store.list()).toEqual([{ id: project.id, name: 'Shared plan, edited', updatedAt: expect.any(String) }]);

    const other = createServerStore('/api/projects', emptyBrowser());
    const loaded = await other.load(project.id);
    expect(loaded?.name).toBe('Shared plan, edited');
    expect(loaded?.floors[0].backgroundImage?.dataUrl).toBe(image);
  });

  it('refuses to overwrite a plan someone else changed since it was opened', async () => {
    const a = createServerStore('/api/projects', emptyBrowser()), b = createServerStore('/api/projects', emptyBrowser());
    const project = createDefaultProject('Plan');
    await a.load(project.id);
    await a.save(project);
    const theirs = (await b.load(project.id))!;
    theirs.name = 'Their edit';
    await b.save(theirs);
    await expect(a.assertCurrent(project.id)).rejects.toBeInstanceOf(ProjectConflictError);
    await expect(a.save({ ...project, name: 'Mine' })).rejects.toBeInstanceOf(ProjectConflictError);
    const copy = await a.saveCopy({ ...project, name: 'Mine' });
    expect(copy.id).not.toBe(project.id);
    expect((await a.list()).map(p => p.name).sort()).toEqual(['Mine (Recovered copy)', 'Their edit']);
  });

  it('deletes a plan and does not recreate it from a stale editor', async () => {
    const store = createServerStore('/api/projects', emptyBrowser());
    const project = createDefaultProject('Gone');
    await store.load(project.id);
    await store.save(project);
    await store.list();
    await store.delete(project.id);
    expect(await store.list()).toEqual([]);
    expect(await store.has(project.id)).toBe(true);
    await expect(store.save(project)).rejects.toBeInstanceOf(ProjectConflictError);
  });

  it('copies the plans saved in this browser to the server once', async () => {
    const local = createDefaultProject('Saved in this browser');
    const browser: DataStore = { ...emptyBrowser(), list: async () => [{ id: local.id, name: local.name, updatedAt: '' }], load: async () => local,
      getThumbnails: async () => ({ [local.id]: 'data:image/jpeg;base64,xx' }) };
    const store = createServerStore('/api/projects', browser);
    expect((await store.list()).map(p => p.name)).toEqual(['Saved in this browser']);
    expect(await store.getThumbnails()).toEqual({ [local.id]: 'data:image/jpeg;base64,xx' });
    const puts = server.calls.filter(c => c.method === 'PUT').length;
    await store.list();
    await createServerStore('/api/projects', browser).list();
    expect(server.calls.filter(c => c.method === 'PUT').length).toBe(puts);
  });
});

describe('server project library: imported 3D models', () => {
  // A real GLB padded past the asset threshold with an extra chunk (glTF readers ignore unknown chunks).
  const glb = (() => {
    const base = readFileSync('tests/fixtures/local-model-textured-box.glb');
    const pad = Buffer.alloc(8 + 120_000, 7);
    pad.writeUInt32LE(120_000, 0); pad.writeUInt32LE(0x58585858, 4);
    const out = Buffer.concat([base, pad]);
    out.writeUInt32LE(out.length, 8);
    return out;
  })();
  function withModel(name: string) {
    const value = roomProject(), { plan, mapping } = webToNative(value, undefined);
    value.name = name;
    value.customModels = [{ id: 'box', name: 'Box', assetName: 'box.glb', sourceFilename: 'box.glb', sha256: createHash('sha256').update(glb).digest('hex'),
      byteLength: glb.length, width: 100, depth: 75, height: 50 }];
    value.projectPackage = { version: 1, native: plan, mapping, assets: { 'assets/box.glb': glb.toString('base64') } };
    return value;
  }
  let server: ReturnType<typeof fakeServer>;
  beforeEach(() => {
    server = fakeServer();
    vi.stubGlobal('fetch', server.fetch);
    const items = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v),
      removeItem: (k: string) => void items.delete(k), key: () => null, length: 0 });
    vi.stubGlobal('indexedDB', {});
  });

  it('sends a packaged model once as an asset: the plan and its autosaves stay small, and it loads back exactly', async () => {
    const store = createServerStore('/api/projects', emptyBrowser());
    const project = withModel('With a model');
    const encoded = project.projectPackage!.assets['assets/box.glb'];
    expect(encoded.length).toBeGreaterThan(64 * 1024);
    await store.load(project.id);
    await store.save(project);
    project.name = 'With a model, edited';
    await store.save(project);
    expect(server.calls.filter(c => c.method === 'POST' && c.path === '/assets')).toHaveLength(1);
    expect(Math.max(...server.calls.filter(c => c.method === 'PUT').map(c => c.size))).toBeLessThan(50_000);
    const stored = server.projects.get(project.id)!.data;
    expect(stored).not.toContain(encoded.slice(0, 200));
    expect(JSON.parse(stored).projectPackage.assets['assets/box.glb']).toMatch(/^opasset:[0-9a-f]{64}$/);

    const loaded = await createServerStore('/api/projects', emptyBrowser()).load(project.id);
    expect(loaded?.projectPackage?.assets['assets/box.glb']).toBe(encoded);
    expect(loaded?.customModels).toEqual(project.customModels);
  });

  it('keeps small packaged files in the plan, and reads plans saved before with the model inline', async () => {
    const project = withModel('Inline before');
    const small = Buffer.alloc(300, 1).toString('base64');
    project.projectPackage!.assets['assets/note.bin'] = small;
    // As stored by the earlier client: everything inline.
    server.projects.set(project.id, { rev: 1, data: JSON.stringify(project), deleted: false });
    const store = createServerStore('/api/projects', emptyBrowser());
    const loaded = (await store.load(project.id))!;
    expect(loaded.projectPackage?.assets['assets/box.glb']).toBe(project.projectPackage!.assets['assets/box.glb']);
    await store.save(loaded);
    const stored = JSON.parse(server.projects.get(project.id)!.data);
    expect(stored.projectPackage.assets['assets/box.glb']).toMatch(/^opasset:/);
    expect(stored.projectPackage.assets['assets/note.bin']).toBe(small);
  });
});
