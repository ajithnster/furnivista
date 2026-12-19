import { FormEvent, useEffect, useRef, useState } from "react";
import { Build, FieldOptions, SessionState, SpecStatus, SpecValue, editSpec, getSession, newSession, sendMessage, setModel } from "./api";
import { Viewer } from "./Viewer";

type Msg = { role: "user" | "assistant" | "error"; text: string };

const GREETING =
  "Hi. Tell me about the workstation you need: size, working height, tabletop and frame finish, and any " +
  "fixtures (glass screen, drawers, floor pedestal, lower shelf, monitor arms, castors). I'll ask about anything that's " +
  "missing, then build the 3D model.";

const EXAMPLES = [
  "1600 wide, 800 deep, standing height, oak top",
  "Standard size with a 200 mm glass screen at the back, same width as the table",
  "I need a bench for electronics assembly",
];

// What each model costs relative to the others, for the picker's tooltip.
const MODEL_HINTS: Record<string, string> = {
  "claude-opus-5-5": "Claude Opus 5.5: most capable, highest cost",
  "claude-sonnet-5-5": "Claude Sonnet 5.5: about half the cost of Best",
  "claude-haiku-5-5": "Claude Haiku 5.5: about 40× cheaper than Best; may need more corrections",
};
const MODEL_KEY = "ws-model";

function fmt(key: string, v: unknown) {
  if (v === undefined) return null;
  if (typeof v === "number") return key.endsWith("_mm") ? `${v.toLocaleString()} mm` : String(v);
  if (typeof v === "string" && (v.startsWith("RAL ") || v.startsWith("#"))) return v;
  return String(v).replace(/_/g, " ");
}

export function App() {
  const [state, setState] = useState<SessionState | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([{ role: "assistant", text: GREETING }]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [building, setBuilding] = useState(false);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const logRef = useRef<HTMLDivElement>(null);

  // Start (or resume) a session.
  useEffect(() => {
    const saved = sessionStorage.getItem("ws-session");
    const model = localStorage.getItem(MODEL_KEY);
    (saved ? getSession(saved).catch(() => newSession(model)) : newSession(model))
      .then((s) => {
        sessionStorage.setItem("ws-session", s.session_id);
        setState(s);
      })
      .catch((e) => setMsgs((m) => [...m, { role: "error", text: `Can't reach the server: ${e.message}` }]));
  }, []);

  // Poll while the drawing is being generated.
  const drawingPending = state?.build?.drawing === "pending";
  useEffect(() => {
    if (!drawingPending || !state) return;
    const t = setInterval(() => getSession(state.session_id).then(setState).catch(() => {}), 2000);
    return () => clearInterval(t);
  }, [drawingPending, state?.session_id]);

  // Embedded in the officein editor (an iframe on the same site): tell it about each build, so it can offer
  // to add the workstation to the plan's products. The message goes to this site's own origin only.
  const buildId = state?.build?.id;
  useEffect(() => {
    const b = state?.build;
    if (!b || window.parent === window) return;
    window.parent.postMessage({
      type: "workstation-ai-build", id: b.id, summary: b.summary,
      glb: new URL(b.files.glb, window.location.href).href,
      widthMm: typeof b.spec?.width_mm === "number" ? b.spec.width_mm : undefined,
      depthMm: typeof b.spec?.depth_mm === "number" ? b.spec.depth_mm : undefined,
    }, window.location.origin);
  }, [buildId]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
  }, [msgs, busy]);

  async function send(text: string) {
    if (!state || busy || !text.trim()) return;
    setMsgs((m) => [...m, { role: "user", text }]);
    setInput("");
    setBusy(true);
    try {
      const r = await sendMessage(state.session_id, text);
      setState(r);
      setMsgs((m) => [...m, { role: "assistant", text: r.reply }]);
    } catch (e) {
      setMsgs((m) => [...m, { role: "error", text: (e as Error).message }]);
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    send(input);
  }

  function restart() {
    sessionStorage.removeItem("ws-session");
    setMsgs([{ role: "assistant", text: GREETING }]);
    newSession(localStorage.getItem(MODEL_KEY)).then((s) => {
      sessionStorage.setItem("ws-session", s.session_id);
      setState(s);
    });
  }

  // Applies from the next message of this design, and to new designs.
  async function chooseModel(model: string) {
    if (!state || model === state.model) return;
    localStorage.setItem(MODEL_KEY, model);
    try {
      setState(await setModel(state.session_id, model));
    } catch (e) {
      setMsgs((m) => [...m, { role: "error", text: (e as Error).message }]);
    }
  }

  // Spec form: each change is stored at once (no Claude call); Regenerate rebuilds the model from it.
  async function editField(key: string, value: SpecValue | null, rebuild = false) {
    if (!state) return;
    try {
      const r = await editSpec(state.session_id, rebuild ? {} : { [key]: value }, rebuild);
      setState(r);
      setFormErrors(r.rejected);
    } catch (e) {
      setFormErrors([(e as Error).message]);
    }
  }

  async function regenerate() {
    setBuilding(true);
    try {
      await editField("", null, true);
    } finally {
      setBuilding(false);
    }
  }

  const build = state?.build ?? null;
  // The build no longer matches the spec once a field differs from what it was built with.
  const stale =
    !!build && !!state && Object.entries(state.spec.values).some(([k, v]) => build.spec?.[k] !== v);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden />
          Workstation configurator
        </div>
        <div className="topbar-actions">
          {state && (
            <>
              <div className="model-pick" role="radiogroup" aria-label="AI model">
                <span className="model-label">AI model</span>
                {Object.entries(state.models).map(([id, label]) => (
                  <button
                    key={id}
                    role="radio"
                    aria-checked={state.model === id}
                    className={state.model === id ? "on" : ""}
                    title={MODEL_HINTS[id] ?? id}
                    onClick={() => chooseModel(id)}
                    disabled={busy}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="spend" title="Estimated Claude API cost of this design so far">
                This design: ${state.cost_usd.toFixed(state.cost_usd < 0.1 ? 3 : 2)}
              </span>
            </>
          )}
          <button className="ghost" onClick={restart} disabled={busy}>
            New design
          </button>
        </div>
      </header>

      <main className="layout">
        <section className="chat" aria-label="Chat">
          <div className="log" ref={logRef}>
            {msgs.map((m, i) => (
              <div key={i} className={`msg ${m.role}`}>
                {m.text}
              </div>
            ))}
            {busy && (
              <div className="msg assistant typing" aria-live="polite">
                <span />
                <span />
                <span />
              </div>
            )}
            {msgs.length === 1 && (
              <div className="examples">
                {EXAMPLES.map((ex) => (
                  <button key={ex} onClick={() => send(ex)} disabled={!state || busy}>
                    {ex}
                  </button>
                ))}
              </div>
            )}
          </div>
          <form className="composer" onSubmit={onSubmit}>
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send(input);
                }
              }}
              placeholder="Describe the workstation…"
              rows={2}
              disabled={!state}
            />
            <button type="submit" disabled={!state || busy || !input.trim()}>
              Send
            </button>
          </form>
        </section>

        <section className="workspace">
          <Viewer url={build ? build.files.glb : null} />
          <div className="panels">
            {state && (
              <SpecPanel
                spec={state.spec}
                labels={state.labels}
                options={state.options}
                disabled={busy || building}
                building={building}
                hasBuild={!!build}
                errors={formErrors}
                onChange={editField}
                onRegenerate={regenerate}
              />
            )}
            <BuildPanel build={build} stale={stale} />
          </div>
        </section>
      </main>
    </div>
  );
}

const pretty = (s: string) => s.replace(/_/g, " ");

function SpecPanel(props: {
  spec: SpecStatus;
  labels: Record<string, string>;
  options: Record<string, FieldOptions>;
  disabled: boolean;
  building: boolean;
  hasBuild: boolean;
  errors: string[];
  onChange: (key: string, value: SpecValue | null) => void;
  onRegenerate: () => void;
}) {
  const { spec, labels, options, disabled, building, hasBuild, errors, onChange, onRegenerate } = props;
  const v = spec.values;
  // The server decides which fields are required (fixture settings appear once a fixture is chosen).
  const rows = spec.required;
  const done = rows.filter((k) => v[k] !== undefined).length;
  const problems = [...errors, ...spec.problems.filter((p) => !errors.includes(p))];

  function field(k: string, optional: boolean) {
    const o = options[k];
    const cur = v[k];
    const set = cur !== undefined;
    let choices: [string, string][] = [];
    if (o?.kind === "enum") choices = o.choices.map((c) => [c, pretty(c)]);
    else if (o?.kind === "number") {
      const nums = o.choices.includes(cur as number) || !set ? o.choices : [...o.choices, cur as number].sort((a, b) => a - b);
      choices = nums.map((n) => [String(n), k.endsWith("_mm") ? `${n.toLocaleString()} mm` : String(n)]);
    } else if (o?.kind === "color") {
      choices = o.choices.map(([val, label]) => [val, label]);
      if (set && !o.choices.some(([val]) => val === cur)) choices.unshift([String(cur), String(cur)]);
    }
    return (
      <div key={k} className={set ? "set" : optional ? "default" : "missing"}>
        <dt>{labels[k] ?? k}</dt>
        <dd>
          {spec.swatches[k] && <span className="swatch" style={{ background: spec.swatches[k] }} />}
          {o ? (
            <select
              aria-label={labels[k] ?? k}
              value={set ? String(cur) : ""}
              disabled={disabled}
              onChange={(e) => {
                const raw = e.target.value;
                onChange(k, raw === "" ? "" : o.kind === "number" ? Number(raw) : raw);
              }}
            >
              {optional ? (
                <option value="">{spec.optional_defaults[k]}</option>
              ) : (
                !set && (
                  <option value="" disabled>
                    choose…
                  </option>
                )
              )}
              {choices.map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>
          ) : (
            fmt(k, cur) ?? "needed"
          )}
        </dd>
      </div>
    );
  }

  return (
    <div className="panel">
      <div className="panel-head">
        <h2>Specification</h2>
        <div className="panel-actions">
          <span className={`pill ${spec.complete ? "ok" : ""}`}>
            {spec.complete ? "Complete" : `${done} of ${rows.length}`}
          </span>
          <button
            className="regen"
            onClick={onRegenerate}
            disabled={disabled || !spec.complete}
            title={spec.complete ? "Build the 3D model from these values (no AI cost)" : "Set every field first"}
          >
            {building ? "Building…" : hasBuild ? "↻ Regenerate" : "Build model"}
          </button>
        </div>
      </div>
      <dl className="spec">
        {rows.map((k) => field(k, false))}
        {spec.optional.map((k) => field(k, true))}
      </dl>
      {problems.length > 0 && (
        <ul className="problems">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function BuildPanel({ build, stale }: { build: Build | null; stale: boolean }) {
  if (!build) {
    return (
      <div className="panel">
        <div className="panel-head">
          <h2>Model</h2>
        </div>
        <p className="muted">Not built yet. The model is built as soon as every field is set.</p>
      </div>
    );
  }
  const r = build.report;
  const [x, y, z] = r.bbox_mm;
  const dl = (key: string, label: string) =>
    build.files[key] ? (
      <a className="file" href={build.files[key]} download>
        {label}
      </a>
    ) : (
      <span className="file disabled">{label}</span>
    );
  return (
    <div className="panel">
      <div className="panel-head">
        <h2>Model</h2>
        <span className={`pill ${r.ok ? "ok" : "bad"}`}>{r.ok ? "Checks passed" : "Check failures"}</span>
      </div>
      {stale && <p className="note">The specification has changed since this build. Press Regenerate to rebuild it.</p>}
      <p className="summary">{build.summary}</p>
      <p className="muted">
        Overall {x.toLocaleString()} × {y.toLocaleString()} × {z.toLocaleString()} mm · {r.parts} parts ·{" "}
        {r.components === 1 ? "one connected assembly" : `${r.components} separate groups`}
        {r.overlaps.length > 0 && ` · ${r.overlaps.length} overlaps`}
        {r.floating.length > 0 && ` · ${r.floating.length} floating`}
      </p>
      <div className="files">
        {dl("step", "STEP")}
        {dl("glb", "GLB")}
        {dl("dxf", "DXF drawing")}
        {dl("svg", "SVG drawing")}
        {dl("png", "Drawing PNG")}
      </div>
      {build.drawing === "pending" && <p className="muted small">Generating the 2D drawing…</p>}
      {build.drawing === "failed" && <p className="note">The 2D drawing failed; the 3D files are fine.</p>}
    </div>
  );
}
