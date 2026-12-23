<script lang="ts">
  import { sidebarOpen, sidebarWidth } from "../../lib/stores/ui";
  import BranchList from "../branches/BranchList.svelte";
  import TagList from "../tags/TagList.svelte";
  import BranchActionsHost from "../branches/BranchActionsHost.svelte";
  import WorktreeList from "../worktrees/WorktreeList.svelte";
  import SubmoduleList from "../submodules/SubmoduleList.svelte";
  import PullRequestsEntry from "../github/PullRequestsEntry.svelte";
  import LfsEntry from "../lfs/LfsEntry.svelte";
  import { t } from "../../lib/i18n";

  const isOpen = $derived($sidebarOpen);
  const width = $derived($sidebarWidth);
</script>

{#if isOpen}
  <aside class="sidebar" aria-label={$t("a11y.sidebar")} data-panel style="width: {width}px; min-width: 160px;">
    <BranchList />
    <TagList />
    <WorktreeList />
    <SubmoduleList />
    <PullRequestsEntry />
    <LfsEntry />
  </aside>
{/if}
<!-- Branch list / remotes: global actions + remotes dialog, mounted even when the sidebar is hidden -->
<BranchActionsHost />

<style>
  .sidebar {
    display: flex;
    flex-direction: column;
    background: var(--color-surface);
    overflow-y: auto;
    overflow-x: hidden;
  }
</style>
