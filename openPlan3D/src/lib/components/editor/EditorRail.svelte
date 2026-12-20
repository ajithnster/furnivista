<script lang="ts">
  /** The office editor's graphite section rail: picks the left tool panel's section; picking the open
   *  section again collapses the panel. */
  import { t } from '$lib/i18n';
  import { EDITOR_SECTIONS, editorSection, toolPanelOpen, type EditorSection } from '$lib/stores/editorUi';
  import EdIcon, { type EdIconName } from './EdIcon.svelte';

  let { footer }: { footer?: import('svelte').Snippet } = $props();

  const ICONS: Record<EditorSection, EdIconName> = {
    select: 'select', draw: 'wall', furniture: 'chair', openings: 'door', walls: 'column', lighting: 'lamp', imported: 'model',
  };

  function pick(section: EditorSection) {
    if ($editorSection === section && $toolPanelOpen) toolPanelOpen.set(false);
    else { editorSection.set(section); toolPanelOpen.set(true); }
  }
</script>

<nav class="rail" aria-label={$t('editor.sections')}>
  <div class="rail-list">
    {#each EDITOR_SECTIONS as section (section)}
      {@const active = $editorSection === section && $toolPanelOpen}
      <button type="button" class="rail-btn" aria-pressed={active} onclick={() => pick(section)} title={$t(`editor.section.${section}`)}>
        <EdIcon name={ICONS[section]} size={20} />
        <span class="rail-label">{$t(`editor.rail.${section}`)}</span>
      </button>
    {/each}
  </div>
  {#if footer}<div class="rail-foot">{@render footer()}</div>{/if}
</nav>

<style>
  .rail { flex: none; width: 68px; height: 100%; display: flex; flex-direction: column; background: #262b27; border-right: 1px solid #141816; padding: 8px 6px; gap: 8px; }
  .rail-list { display: flex; flex-direction: column; gap: 2px; }
  .rail-btn { width: 100%; display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 8px 2px 7px; border-radius: 10px; color: #a9b0a5; position: relative; }
  .rail-btn:hover { color: #f2efe8; background: rgb(255 255 255 / .07); }
  .rail-btn[aria-pressed="true"] { color: #fff; background: rgb(101 124 62 / .9); }
  .rail-btn:focus-visible { outline: 2px solid #9db46a; outline-offset: 1px; }
  .rail-label { font-size: 10px; font-weight: 550; line-height: 1.15; text-align: center; letter-spacing: .01em; }
  .rail-foot { margin-top: auto; display: flex; flex-direction: column; align-items: center; gap: 4px; }
  @media (max-height: 700px) { .rail-label { display: none; } .rail-btn { padding: 10px 2px; } }
</style>
