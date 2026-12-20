/**
 * Editor layout state (Workplace plan editor): which section of the tool panel is open, whether the
 * inspector is shown, the panel width, Preview, and the canvas view controls the top bar drives (grid,
 * fit to screen). Display state only: nothing here is saved with a project.
 */
import { writable, type Writable } from 'svelte/store';

/** A store kept in this browser's localStorage (falls back to memory where storage is unavailable). */
function remembered<T>(key: string, initial: T, valid: (value: unknown) => value is T): Writable<T> {
  let start = initial;
  try {
    const raw = globalThis.localStorage?.getItem(key);
    if (raw !== null && raw !== undefined) { const parsed = JSON.parse(raw); if (valid(parsed)) start = parsed; }
  } catch { /* private mode or bad JSON: the default */ }
  const store = writable<T>(start);
  store.subscribe(value => { try { globalThis.localStorage?.setItem(key, JSON.stringify(value)); } catch { /* ignore */ } });
  return store;
}

export const EDITOR_SECTIONS = ['select', 'draw', 'furniture', 'openings', 'walls', 'lighting', 'imported'] as const;
export type EditorSection = typeof EDITOR_SECTIONS[number];
const isSection = (v: unknown): v is EditorSection => typeof v === 'string' && (EDITOR_SECTIONS as readonly string[]).includes(v);

/** The open section of the left tool panel. */
export const editorSection = remembered<EditorSection>('officein.editor.section', 'furniture', isSection);
/** The tool panel beside the rail is open (closed: the rail alone, for more canvas). */
export const toolPanelOpen = remembered<boolean>('officein.editor.panelOpen', true, (v): v is boolean => typeof v === 'boolean');
/** Width of the tool panel in px (dragged by its edge). */
export const PANEL_MIN = 260, PANEL_MAX = 440;
export const toolPanelWidth = remembered<number>('officein.editor.panelWidth', 320,
  (v): v is number => typeof v === 'number' && v >= PANEL_MIN && v <= PANEL_MAX);
/** The properties inspector on the right is expanded. */
export const inspectorOpen = remembered<boolean>('officein.editor.inspectorOpen', true, (v): v is boolean => typeof v === 'boolean');

/** Preview: the plan in 3D on the whole window, without the editing panels (Esc leaves). */
export const previewMode = writable(false);

/** Grid on the 2D canvas (the canvas's G key and the top bar share it). */
export const canvasGrid = writable(true);
/** Each increment asks the 2D canvas to fit the plan to the screen ('plan') or the selection ('selection'). */
export const canvasFit = writable<{ n: number; target: 'plan' | 'selection' }>({ n: 0, target: 'plan' });
export function requestFit(target: 'plan' | 'selection' = 'plan') {
  canvasFit.update(f => ({ n: f.n + 1, target }));
}

/** Ask the 3D view to open its walkthrough video panel (the AI menu's realistic walkthrough). */
export const walkthroughPanelRequest = writable(0);
