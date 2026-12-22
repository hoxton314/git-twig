<script lang="ts">
  /**
   * Hosts the conflict / rebase dialogs and registers their keybinding
   * actions (also reachable from the command palette via ACTIONS).
   */
  import { onMount } from "svelte";
  import { get } from "svelte/store";
  import ContinueDialog from "./ContinueDialog.svelte";
  import ConflictResolver from "./ConflictResolver.svelte";
  import RebaseDialog from "../rebase/RebaseDialog.svelte";
  import InteractiveRebase from "../rebase/InteractiveRebase.svelte";
  import { onAction } from "../../lib/keybindings";
  import { activeRepoPath } from "../../lib/stores/repos";
  import { toast } from "../../lib/stores/toasts";
  import {
    operationState,
    requestContinue,
    abortOperation,
    skipOperation,
    openConflictResolver,
    openRebaseDialog,
    openInteractiveRebase,
    forcePush,
  } from "../../lib/stores/operation";
  import { tr } from "../../lib/i18n";

  function inRepo(fn: (path: string) => void) {
    return () => {
      const path = get(activeRepoPath);
      if (path) fn(path);
    };
  }

  function needsOperation(fn: (path: string) => void) {
    return inRepo((path) => {
      const st = get(operationState);
      if (!st || st.kind === "none") {
        toast("info", tr("conflicts.noOperation"));
        return;
      }
      fn(path);
    });
  }

  onMount(() => {
    const unsubs = [
      onAction("force_push", inRepo(forcePush)),
      onAction("rebase_onto", inRepo((path) => openRebaseDialog(path, ""))),
      onAction("interactive_rebase", inRepo((path) => openInteractiveRebase(path, ""))),
      onAction("operation_continue", needsOperation(requestContinue)),
      onAction("operation_abort", needsOperation(abortOperation)),
      onAction("operation_skip", needsOperation(skipOperation)),
      onAction("resolve_conflicts", inRepo((path) => openConflictResolver(path, null))),
    ];
    return () => unsubs.forEach((u) => u());
  });
</script>

<ContinueDialog />
<ConflictResolver />
<RebaseDialog />
<InteractiveRebase />
