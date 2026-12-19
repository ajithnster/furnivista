<script lang="ts" module>
  export type RowAction = 'open' | 'details' | 'duplicate' | 'delete';
</script>

<script lang="ts">
  /** A project's actions (open, edit details, duplicate, delete) behind a "more" button. */
  import { tick } from 'svelte';
  import { t } from '$lib/i18n';
  import Icon from './Icon.svelte';

  let { name, disabled = false, onaction }: { name: string; disabled?: boolean; onaction: (a: RowAction) => void } = $props();
  let open = $state(false);
  let wrap = $state<HTMLDivElement>();
  let trigger = $state<HTMLButtonElement>();

  async function show() {
    open = true;
    await tick();
    wrap?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }
  function pick(a: RowAction) { open = false; onaction(a); }
  function onKey(e: KeyboardEvent) {
    const items = [...(wrap?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') { e.stopPropagation(); open = false; trigger?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
  }
  function outside(e: MouseEvent) { if (open && !wrap?.contains(e.target as Node)) open = false; }
</script>

<svelte:window onclick={outside} />

<div class="rm" bind:this={wrap} onkeydown={onKey} role="presentation">
  <button bind:this={trigger} type="button" class="sh-btn sh-btn-ghost sh-btn-sm sh-btn-icon rm-btn" {disabled}
    aria-haspopup="menu" aria-expanded={open} aria-label={$t('library.actions', { name })}
    onclick={(e) => { e.stopPropagation(); if (open) open = false; else void show(); }}><Icon name="more" size={18} /></button>
  {#if open}
    <div class="rm-menu" role="menu">
      <button type="button" role="menuitem" onclick={() => pick('open')}>{$t('library.open')}</button>
      <button type="button" role="menuitem" onclick={() => pick('details')}>{$t('shell.editDetails')}</button>
      <button type="button" role="menuitem" onclick={() => pick('duplicate')}>{$t('library.duplicate')}</button>
      <button type="button" role="menuitem" class="danger" onclick={() => pick('delete')}>{$t('library.delete')}</button>
    </div>
  {/if}
</div>

<style>
  .rm { position: relative; }
  .rm-btn { width: 32px; }
  .rm-menu { position: absolute; right: 0; top: calc(100% + 4px); z-index: 20; min-width: 168px; background: #fff; border: 1px solid var(--sh-line);
    border-radius: 9px; box-shadow: var(--sh-shadow-lg); padding: 5px; }
  .rm-menu button { display: block; width: 100%; text-align: left; padding: 8px 10px; border: 0; background: none; border-radius: 6px; font: 14px inherit; color: var(--sh-ink); cursor: pointer; }
  .rm-menu button:hover, .rm-menu button:focus-visible { background: #f3f1ec; outline: none; }
  .rm-menu .danger { color: var(--sh-danger); }
</style>
