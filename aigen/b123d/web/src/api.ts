export type SpecValue = number | string;

export interface SpecStatus {
  values: Record<string, SpecValue>;
  required: string[];
  optional: string[];
  optional_defaults: Record<string, string>;
  swatches: Record<string, string>;
  missing: string[];
  problems: string[];
  complete: boolean;
}

export interface BuildReport {
  parts: number;
  contacts: number;
  components: number;
  invalid: string[];
  overlaps: [string, string, number][];
  floating: string[];
  bbox_mm: [number, number, number];
  ok: boolean;
}

export interface Build {
  id: string;
  summary: string;
  report: BuildReport;
  files: Record<string, string>;
  spec?: Record<string, SpecValue>;
  drawing: "pending" | "ready" | "failed";
}

export interface SessionState {
  session_id: string;
  spec: SpecStatus;
  labels: Record<string, string>;
  build: Build | null;
  model: string;
  models: Record<string, string>;
  cost_usd: number;
  options: Record<string, FieldOptions>;
}

// Dropdown choices for a spec field; colour choices are [value, label, hex].
export type FieldOptions =
  | { kind: "enum"; choices: string[] }
  | { kind: "number"; choices: number[] }
  | { kind: "color"; choices: [string, string, string][] };

// Relative URLs: the app also runs under a path (medharank.com/officein/aigen/), not only at /.
async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body.detail) detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
    } catch {
      /* not JSON */
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const newSession = (model?: string | null) =>
  call<SessionState>("api/sessions", { method: "POST", body: JSON.stringify({ model: model ?? null }) });

export const setModel = (session_id: string, model: string) =>
  call<SessionState>(`api/sessions/${session_id}/model`, { method: "PUT", body: JSON.stringify({ model }) });

export const getSession = (id: string) => call<SessionState>(`api/sessions/${id}`);

export const sendMessage = (session_id: string, message: string) =>
  call<SessionState & { reply: string }>("api/chat", {
    method: "POST",
    body: JSON.stringify({ session_id, message }),
  });

// Edit the spec from the form, and rebuild when `build` is set. No Claude call.
export const editSpec = (session_id: string, values: Record<string, SpecValue | null>, build = false) =>
  call<SessionState & { rejected: string[] }>(`api/sessions/${session_id}/spec`, {
    method: "POST",
    body: JSON.stringify({ values, build }),
  });
