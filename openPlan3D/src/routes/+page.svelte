<script lang="ts">
  /** Home: the OfficeIn dashboard on the office site; the project library elsewhere, and whenever the plan
   *  is being handed over by an embedding page (?handoff=1, the meeting room planner). */
  import { page } from '$app/state';
  import { isWorkplace } from '$lib/utils/siteMode';
  import Dashboard from '$lib/components/shell/Dashboard.svelte';
  import ProjectLibrary from '$lib/components/ProjectLibrary.svelte';

  const dashboard = isWorkplace() && page.url.searchParams.get('handoff') !== '1';
</script>

{#if dashboard}<Dashboard />{:else}<ProjectLibrary />{/if}
