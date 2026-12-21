/**
 * The project library kept on the server (PUBLIC_PROJECTS_ENDPOINT, e.g. /officein/api/projects; see
 * server/officein_catalog.py), so every computer behind the same login opens the same plans.
 *
 * Each save names the revision it replaces, and the server refuses it (ProjectConflictError) when the plan
 * changed elsewhere since, so one person's autosave never overwrites another's edits. Large data URLs
 * (an imported drawing, model files, photos) are uploaded once as assets and sent as "opasset:<sha256>";
 * autosaves then carry only the plan itself. Projects saved in this browser before are copied up once.
 */
import type { Project } from '$lib/models/types';
import { readProject } from '$lib/utils/projectValidation';
import { ProjectConflictError, mutateLibrary, type DataStore } from './datastore';
import { notifyLibraryChange } from './localDatabase';

const ASSET_MIN = 64 * 1024;
const REF = 'opasset:';
const MIGRATED_KEY = 'officein-projects-uploaded';

const unreachable = () => new Error('Could not reach the server. Check your connection: your plan stays open here, and you can download a JSON backup to keep a copy.');

async function failure(res: Response): Promise<Error> {
  let message = '';
  try { message = (await res.json())?.error ?? ''; } catch {}
  if (res.status === 401) return new Error('Your login to the planner has expired. Reload the page and sign in again; your plan stays open here.');
  return new Error(message || `The server could not save the plan (error ${res.status}). Try again, or download a JSON backup.`);
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

const isAsset = (v: unknown): v is string => typeof v === 'string' && v.length >= ASSET_MIN && v.startsWith('data:');
/** An asset of the plan: a large data URL anywhere, or a large file kept in the project package (imported 3D models,
 *  stored as bare base64 under projectPackage.assets: without this they went with the plan on every load and save). */
const assetIn = (project: Project) => {
  const packaged = project.projectPackage?.assets;
  return (holder: unknown, v: unknown): v is string =>
    isAsset(v) || (!!packaged && holder === packaged && typeof v === 'string' && v.length >= ASSET_MIN && !v.startsWith(REF));
};

export function createServerStore(endpoint: string, browser: DataStore): DataStore {
  const base = endpoint.replace(/\/+$/, '');
  const url = (id: string, rest = '') => `${base}/${encodeURIComponent(id)}${rest}`;
  const opened = new Map<string, number | null>();
  const listed = new Map<string, number>();
  const generations = new Map<string, number>();
  const hashOf = new Map<string, string>();
  const known = new Set<string>();

  async function call(input: string, init?: RequestInit): Promise<Response> {
    let res: Response;
    try { res = await fetch(input, { cache: 'no-store', credentials: 'same-origin', ...init }); }
    catch { throw unreachable(); }
    if (res.status === 409) throw new ProjectConflictError();
    return res;
  }
  const json = (body: unknown): RequestInit => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  /** The plan as JSON with its large data URLs replaced by asset references, uploading new assets first. */
  async function pack(project: Project): Promise<string> {
    const big = new Set<string>();
    const asset = assetIn(project);
    JSON.stringify(project, function (_k, v) { if (asset(this, v)) big.add(v); return v; });
    if (hashOf.size > 64) for (const data of [...hashOf.keys()]) if (!big.has(data)) hashOf.delete(data);
    for (const data of big) if (!hashOf.has(data)) hashOf.set(data, await sha256(data));
    const hashes = [...new Set([...big].map(data => hashOf.get(data)!))].filter(h => !known.has(h));
    if (hashes.length) {
      const res = await call(`${base}/assets/check`, { method: 'POST', ...json({ hashes }) });
      if (!res.ok) throw await failure(res);
      const missing = new Set<string>((await res.json()).missing);
      for (const data of big) {
        const hash = hashOf.get(data)!;
        if (missing.has(hash)) {
          const up = await call(`${base}/assets`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: data });
          if (!up.ok) throw await failure(up);
          missing.delete(hash);
        }
        known.add(hash);
      }
    }
    return JSON.stringify(project, function (_k, v) { return asset(this, v) ? REF + hashOf.get(v) : v; });
  }

  /** Swap asset references back for their data. */
  async function unpack(value: unknown): Promise<unknown> {
    const refs = new Set<string>();
    const walk = (v: unknown, visit: (s: string) => string | void): unknown => {
      if (typeof v === 'string') return visit(v) ?? v;
      if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = walk(v[i], visit); return v; }
      if (v && typeof v === 'object') { for (const k of Object.keys(v)) (v as Record<string, unknown>)[k] = walk((v as Record<string, unknown>)[k], visit); return v; }
      return v;
    };
    walk(value, s => { if (s.startsWith(REF)) refs.add(s.slice(REF.length)); });
    if (!refs.size) return value;
    const data = new Map<string, string>();
    await Promise.all([...refs].map(async hash => {
      const res = await call(`${base}/assets/${hash}`, { cache: 'default' });
      if (!res.ok) throw new Error('An image in this plan is missing on the server. Download a JSON backup from the browser that saved it.');
      const text = await res.text();
      data.set(hash, text);
      hashOf.set(text, hash);
      known.add(hash);
    }));
    return walk(value, s => s.startsWith(REF) ? data.get(s.slice(REF.length)) : undefined);
  }

  /** The stored plan and its revision; null when there is none (deleted: true when it was deleted). */
  async function fetchProject(id: string): Promise<{ rev: number; project: Project } | { rev: null; deleted: boolean }> {
    const res = await call(url(id));
    if (res.status === 404 || res.status === 410) return { rev: null, deleted: res.status === 410 };
    if (!res.ok) throw await failure(res);
    const body = await res.json();
    const project = readProject(await unpack(body.project));
    if (project.id !== id) throw new Error('The saved project ID does not match its library entry.');
    return { rev: body.rev, project };
  }

  async function put(project: Project, rev: number | null): Promise<number> {
    const packed = await pack(project);
    const res = await call(url(project.id), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: `{"rev":${rev ?? 'null'},"project":${packed}}` });
    if (!res.ok) throw await failure(res);
    return (await res.json()).rev;
  }

  const newId = () => globalThis.crypto?.randomUUID?.() ?? `project-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

  async function putCopy(copy: Project): Promise<number> {
    for (let attempts = 0; attempts < 5; attempts++) {
      copy.id = newId();
      try { return await put(copy, null); }
      catch (error) { if (!(error instanceof ProjectConflictError)) throw error; }
    }
    throw new Error('Could not choose a new project ID. Try saving a copy again.');
  }

  /** Copy the plans this browser holds that the server has not had yet (saved before the library moved to the
   *  server, or added since by a library restore or package import), once each; the browser copies stay as a backup. */
  let migration: Promise<void> | null = null;
  const migrate = () => migration ??= upload().finally(() => { migration = null; });
  const upload = async () => {
    if (typeof localStorage === 'undefined' || typeof indexedDB === 'undefined') return;
    try {
      const done = new Set<string>(JSON.parse(localStorage.getItem(MIGRATED_KEY) ?? '[]'));
      const local = await browser.list();
      if (local.every(p => done.has(p.id))) return;
      const thumbs = await browser.getThumbnails();
      for (const entry of local) {
        if (done.has(entry.id)) continue;
        let project: Project | null = null;
        try { project = await browser.load(entry.id); } catch { continue; }
        if (!project) continue;
        try {
          const rev = await put(project, null);
          if (thumbs[entry.id]) await call(url(entry.id, '/thumbnail'), { method: 'PUT', ...json({ rev, dataUrl: thumbs[entry.id] }) }).catch(() => {});
        } catch (error) {
          if (!(error instanceof ProjectConflictError)) continue; // try again next time
        }
        done.add(entry.id);
        localStorage.setItem(MIGRATED_KEY, JSON.stringify([...done]));
      }
    } catch {}
  };

  const check = async (id: string) => {
    const res = await call(url(id, '/rev'));
    if (!res.ok) throw await failure(res);
    return res.json() as Promise<{ rev: number | null; deleted: boolean }>;
  };

  return {
    async has(id) {
      await migrate();
      const state = await check(id);
      return state.rev !== null || state.deleted;
    },

    async assertCurrent(id) {
      if ((await check(id)).rev !== (opened.get(id) ?? null)) throw new ProjectConflictError();
    },

    async save(project) {
      const id = project.id, generation = generations.get(id);
      await mutateLibrary(async () => {
        if (generation !== generations.get(id)) throw new ProjectConflictError();
        const rev = await put(project, opened.get(id) ?? null);
        if (generation !== generations.get(id)) return;
        opened.set(id, rev);
        notifyLibraryChange(id);
      });
    },

    async saveCopy(project, suffix = 'Recovered copy') {
      const copy = readProject(project);
      copy.name = `${copy.name || 'Untitled Project'} (${suffix})`;
      copy.createdAt = copy.updatedAt = new Date();
      return mutateLibrary(async () => {
        const rev = await putCopy(copy);
        opened.set(copy.id, rev);
        notifyLibraryChange(copy.id);
        return copy;
      });
    },

    async load(id) {
      generations.set(id, (generations.get(id) ?? 0) + 1);
      await migrate();
      const stored = await fetchProject(id);
      opened.set(id, stored.rev);
      return stored.rev === null ? null : stored.project;
    },

    async list() {
      await migrate();
      const res = await call(`${base}/`);
      if (!res.ok) throw await failure(res);
      const all: { id: string; name: string; updatedAt: string; rev: number }[] = await res.json();
      listed.clear();
      for (const p of all) listed.set(p.id, p.rev);
      return all.map(({ id, name, updatedAt }) => ({ id, name, updatedAt }));
    },

    async delete(id) {
      await mutateLibrary(async () => {
        const rev = listed.get(id) ?? opened.get(id);
        const res = await call(url(id, rev == null ? '' : `?rev=${rev}`), { method: 'DELETE' });
        if (!res.ok && res.status !== 404) throw await failure(res);
        listed.delete(id);
        notifyLibraryChange(id);
      });
    },

    async duplicate(id) {
      await mutateLibrary(async () => {});
      const stored = await fetchProject(id);
      if (stored.rev === null) return null;
      const dup = await this.saveCopy(stored.project, 'Copy');
      const thumb = await this.getThumbnail(id);
      if (thumb) await this.saveThumbnail(dup.id, thumb);
      return dup;
    },

    async saveThumbnail(id, dataUrl) {
      const rev = opened.get(id);
      if (rev == null) return;
      try { await call(url(id, '/thumbnail'), { method: 'PUT', ...json({ rev, dataUrl }) }); } catch {}
    },

    async getThumbnail(id) {
      return (await this.getThumbnails())[id] ?? null;
    },

    async getThumbnails() {
      try {
        const res = await call(`${base}/thumbnails`);
        return res.ok ? await res.json() : {};
      } catch { return {}; }
    },
  };
}
