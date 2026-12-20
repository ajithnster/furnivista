<script lang="ts">
  /** The layout as an assembly (Phase 5): its parts by what they do (work surfaces, frame, screens and panels,
   *  storage, cable management, accessories), each as its component, with what it is attached to and whether
   *  the checks found something. A group with a problem opens by itself; choosing a part selects it. */
  import { t } from '$lib/i18n';
  import type { FreePart } from '$lib/workstation/workstationBom';
  import { assemblyTree, type Issue } from '$lib/workstation/workstationAssembly';
  import { issueText, partName } from '$lib/workstation/assemblyText';
  import type { PartModelStatus } from '$lib/workstation/componentModels3d';
  import { catalogVersion } from '$lib/workstation/workstationCatalog';

  let { parts, issues, status, selected, onselect }: {
    parts: FreePart[]; issues: Issue[]; status: Record<string, PartModelStatus>; selected: string | null; onselect: (id: string) => void;
  } = $props();

  const tree = $derived.by(() => { void $catalogVersion; return assemblyTree(parts); });
  const byPart = $derived(issues.reduce<Record<string, Issue[]>>((m, i) => { (m[i.id] ??= []).push(i); return m; }, {}));
  const worst = (id: string) => byPart[id]?.find(i => i.level === 'error')?.level ?? byPart[id]?.find(i => i.level === 'warn')?.level ?? null;
  const problems = $derived(issues.filter(i => i.level !== 'info').length);
  const models = $derived(Object.values(status).filter(s => s.state === 'model').length);
  const mm = (cm: number) => Math.round(cm * 10);
</script>

<details class="wat" open={problems > 0}>
  <summary>
    <span>{$t('assembly.title')}</span>
    <span class="wat-sum">{$t('assembly.summary', { count: parts.length, models })}</span>
    {#if problems}<span class="wat-problems">{$t('assembly.problems', { count: problems })}</span>{/if}
  </summary>
  {#each tree as branch (branch.group)}
    {@const bad = branch.entries.some(e => worst(e.part.id) === 'error' || worst(e.part.id) === 'warn')}
    <details class="wat-group" open={bad || branch.entries.some(e => e.part.id === selected)}>
      <summary>{$t(`assembly.group.${branch.group}`)} <span class="wat-count">{branch.entries.length}</span></summary>
      <ul>
        {#each branch.entries as { part, parent } (part.id)}
          {@const w = worst(part.id)}
          <li>
            <button type="button" class="wat-item" class:wat-on={part.id === selected} data-part-id={part.id}
              title={byPart[part.id]?.map(i => issueText($t, i)).join('\n') ?? ''} onclick={() => onselect(part.id)}>
              <span class="wat-mark wat-{w ?? (status[part.id]?.state === 'model' ? 'model' : 'none')}" aria-hidden="true"></span>
              <span class="wat-text">
                <span class="wat-name">{partName($t, part)}</span>
                <span class="wat-meta">{mm(part.w)} × {mm(part.d)} × {mm(part.h)}{parent ? ` · ${$t('assembly.onParent', { parent: partName($t, parent) })}` : ''}</span>
              </span>
              {#if w}<span class="wat-flag wat-flag-{w}">{w === 'error' ? $t('assembly.flag.error') : $t('assembly.flag.warn')}</span>{/if}
            </button>
          </li>
        {/each}
      </ul>
    </details>
  {/each}
</details>

<style>
  .wat { border: 1px solid var(--rw-line, #e2dccf); border-radius: 10px; background: var(--rw-surface, #fbf9f5); font-size: 0.8125rem; }
  .wat > summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.375rem; padding: 0.5rem 0.625rem; font-weight: 600; cursor: pointer; }
  .wat-sum { font-weight: 400; font-size: 0.75rem; color: var(--rw-muted, #6e6a60); }
  .wat-problems { margin-left: auto; font-size: 0.7rem; font-weight: 600; color: #9b1c1c; }
  .wat-group { border-top: 1px solid var(--rw-line, #e2dccf); }
  .wat-group > summary { padding: 0.375rem 0.625rem; font-size: 0.75rem; font-weight: 600; cursor: pointer; color: var(--rw-charcoal, #252925); }
  .wat-count { font-weight: 400; color: var(--rw-muted, #6e6a60); }
  .wat ul { display: flex; flex-direction: column; padding: 0 0.375rem 0.375rem; }
  .wat-item { display: grid; grid-template-columns: 8px 1fr auto; gap: 0.4rem; align-items: center; width: 100%; padding: 0.25rem 0.375rem; border-radius: 7px; text-align: left; }
  .wat-item:hover { background: var(--rw-ivory-deep, #efeadf); }
  .wat-on { background: var(--rw-olive-soft, #eef0e4) !important; }
  .wat-mark { width: 8px; height: 8px; border-radius: 999px; background: #d6d0c3; }
  .wat-model { background: #3f8f4e; }
  .wat-error { background: #c62828; }
  .wat-warn { background: #d99a12; }
  .wat-text { display: flex; flex-direction: column; min-width: 0; }
  .wat-name { font-size: 0.75rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .wat-meta { font-size: 0.65rem; color: var(--rw-muted, #6e6a60); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .wat-flag { font-size: 0.6rem; font-weight: 700; padding: 1px 5px; border-radius: 999px; }
  .wat-flag-error { background: #fdecec; color: #9b1c1c; }
  .wat-flag-warn { background: #fdf6e3; color: #7a4f05; }
</style>
