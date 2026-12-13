/** Upload floor plan (Projects page and welcome screen): a picture goes to the image converter
 * (planImageImport); a DWG / DXF office layout is read here, as in the sidebar's Layouts import
 * (BuildPanel), and opened straight away with the drawing's own units snapped to the nearest common
 * one (the sidebar shows the size first, to correct them). The CAD readers load only when needed. */
import { convertPlanImage } from '$lib/services/planImageImport';
import type { TranslationKey } from '$lib/i18n';

export const PLAN_FILE_ACCEPT = 'image/png,image/jpeg,image/webp,.dxf,.dwg';
export const isCadPlanFile = (file: File) => /\.(dxf|dwg)$/i.test(file.name);

/** Units a drawing can be in (cm per drawing unit), as offered in the sidebar's layout import. */
export const CAD_UNITS_CM = [0.1, 1, 100, 2.54, 30.48];
export const nearestCadUnit = (cm: number) =>
  CAD_UNITS_CM.reduce((best, u) => Math.abs(Math.log(u / cm)) < Math.abs(Math.log(best / cm)) ? u : best);

type Say = (key: TranslationKey, vars?: Record<string, string | number>) => string;

/** The file as a project for openProject; `onStep` gets each step's text while a drawing is read. */
export async function convertPlanFile(file: File, signal: AbortSignal, say: Say, onStep: (text: string) => void) {
  if (!isCadPlanFile(file)) return convertPlanImage(file, signal);
  const [{ readLayout, layoutToProject }, { cadFileText, CAD_MAX_BYTES, cadConvertEndpoint }] =
    await Promise.all([import('$lib/services/cadLayout'), import('$lib/services/cadFurniture')]);
  if (file.size > CAD_MAX_BYTES) throw new Error(say('cadLayout.tooLarge'));
  if (/\.dwg$/i.test(file.name) && !cadConvertEndpoint()) throw new Error(say('cadLayout.noDwg'));
  const text = await cadFileText(file, signal, p => onStep(
    p.phase === 'upload' ? say('cadLayout.uploading', { pct: Math.round(p.done * 100), mb: (file.size / 1e6).toFixed(1) })
      : p.phase === 'convert' ? say('cadLayout.converting') : say('cadLayout.downloading', { mb: (p.bytes / 1e6).toFixed(1) })));
  onStep(say('cadLayout.reading'));
  await new Promise(r => setTimeout(r, 30));              // let the button show it before the long read
  const layout = readLayout(text);
  onStep(say('cadLayout.opening'));
  return layoutToProject(layout, file.name, nearestCadUnit(layout.unit.cm), signal);
}
