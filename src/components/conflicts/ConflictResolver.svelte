<script lang="ts">
  import Modal from "../shared/Modal.svelte";
  import {
    ChevronUp,
    ChevronDown,
    Loader2,
    Save,
    CheckCircle2,
    Wrench,
    Undo2,
    Pencil,
    Eye,
  } from "lucide-svelte";
  import { ask } from "@tauri-apps/plugin-dialog";
  import { untrack } from "svelte";
  import {
    conflictResolver,
    dialogVisible,
    operationState,
    readOperation,
    refreshOperation,
  } from "../../lib/stores/operation";
  import { activeRepoPath } from "../../lib/stores/repos";
  import { refreshAll } from "../../lib/stores/graph";
  import { settings } from "../../lib/stores/settings";
  import { toast, toastError } from "../../lib/stores/toasts";
  import * as tauri from "../../lib/tauri";
  import { scrollBehavior } from "../../lib/a11y/focus";
  import { roving } from "../../lib/a11y/roving";
  import type { ConflictVersions } from "../../lib/types/git";
  import {
    parseConflicts,
    serializeSegments,
    resolveSegment,
    restoreEol,
    markerLabel,
    type Segment,
    type ConflictSegment,
  } from "../../lib/conflictMarkers";
  import { t, tr, type MessageKey } from "../../lib/i18n";

  type Tab = "result" | "ours" | "theirs" | "base";

  const target = $derived($conflictResolver);
  const file = $derived(target?.file ?? null);
  const visible = $derived(dialogVisible(target, $activeRepoPath));
  const st = $derived($operationState);
  const conflictInfo = $derived(st?.conflicts.find((c) => c.path === file) ?? null);

  let versions = $state<ConflictVersions | null>(null);
  let loading = $state(false);
  let loadError = $state<string | null>(null);
  let segments = $state<Segment[]>([]);
  let tab = $state<Tab>("result");
  let editMode = $state(false);
  let editText = $state("");
  /** The text edit mode started from, for its line endings. */
  let editOriginal = "";
  let dirty = $state(false);
  let saving = $state(false);
  let current = $state(0);
  let scroller = $state<HTMLDivElement | null>(null);

  const conflictIdx = $derived.by(() => {
    const idx: number[] = [];
    segments.forEach((s, i) => {
      if (s.kind === "conflict") idx.push(i);
    });
    return idx;
  });
  const unresolved = $derived(
    conflictIdx.filter((i) => (segments[i] as ConflictSegment).resolution === null).length,
  );
  /** Why the versions can't be shown as editable text, if they can't. */
  const noTextReason = $derived.by(() => {
    if (!versions) return null;
    if (versions.is_symlink) return $t("conflicts.symlink");
    if (versions.is_binary) return $t("conflicts.binary");
    if (versions.not_utf8) return $t("conflicts.notUtf8");
    if (versions.too_large) return $t("conflicts.tooLarge");
    return null;
  });
  const canEditResult = $derived(
    versions !== null && noTextReason === null && versions.merged !== null,
  );

  let loadReq = 0;
  async function load(path: string, f: string) {
    const req = ++loadReq;
    loading = true;
    loadError = null;
    versions = null;
    segments = [];
    dirty = false;
    editMode = false;
    current = 0;
    tab = "result";
    try {
      const v = await tauri.getConflictVersions(path, f);
      if (req !== loadReq) return;
      versions = v;
      segments = v.merged !== null ? parseConflicts(v.merged) : [];
    } catch (err) {
      if (req !== loadReq) return;
      loadError = String(err);
    } finally {
      if (req === loadReq) loading = false;
    }
  }

  $effect(() => {
    if (!target) return;
    const { path, file: f } = target;
    untrack(() => load(path, f));
  });

  function currentText(): string {
    return editMode ? restoreEol(editText, editOriginal) : serializeSegments(segments);
  }

  function toggleEdit() {
    if (editMode) {
      segments = parseConflicts(currentText());
      current = 0;
      editMode = false;
    } else {
      editOriginal = serializeSegments(segments);
      editText = editOriginal;
      editMode = true;
    }
  }

  function choose(si: number, choice: NonNullable<ConflictSegment["choice"]>) {
    const seg = segments[si];
    if (seg.kind !== "conflict") return;
    segments[si] = resolveSegment(seg, choice);
    dirty = true;
    // Advance to the next unresolved conflict.
    const next = conflictIdx.findIndex(
      (i, n) => n > conflictIdx.indexOf(si) && (segments[i] as ConflictSegment).resolution === null,
    );
    if (next !== -1) goTo(next);
  }

  function undo(si: number) {
    const seg = segments[si];
    if (seg.kind !== "conflict") return;
    segments[si] = { ...seg, resolution: null, choice: null };
    dirty = true;
  }

  function goTo(n: number) {
    if (conflictIdx.length === 0) return;
    current = (n + conflictIdx.length) % conflictIdx.length;
    tab = "result";
    queueMicrotask(() => {
      scroller
        ?.querySelector(`[data-conflict="${current}"]`)
        ?.scrollIntoView({ block: "center", behavior: scrollBehavior() });
    });
  }

  /** Ask before throwing away unsaved choices or edits. */
  async function mayDiscard(): Promise<boolean> {
    if (!dirty) return true;
    return ask(tr("conflicts.discardConfirm"), {
      title: tr("conflicts.unsavedTitle"),
      kind: "warning",
    });
  }

  async function close() {
    if (!saving && !(await mayDiscard())) return;
    conflictResolver.set(null);
  }

  async function afterResolved(path: string, resolvedFile: string) {
    await refreshAll(path);
    await refreshOperation(path);
    const remaining = ((await readOperation(path))?.conflicts ?? []).filter((c) => c.path !== resolvedFile);
    dirty = false;
    if (remaining.length > 0) {
      conflictResolver.set({ path, file: remaining[0].path });
    } else {
      conflictResolver.set(null);
      toast("success", tr("conflicts.allResolvedContinue"));
    }
  }

  async function save(stage: boolean) {
    if (!target || saving) return;
    const { path, file: f } = target;
    const text = currentText();
    if (stage && /^(<{7}|>{7})( |$)/m.test(text)) {
      const ok = await ask(tr("conflicts.markersConfirm"), {
        title: tr("conflicts.markersTitle"),
        kind: "warning",
      });
      if (!ok) return;
    }
    saving = true;
    try {
      const res = await tauri.saveResolvedFile(path, f, text, stage);
      if (!res.success) {
        toastError(tr("conflicts.saveFailed"), res.message);
        return;
      }
      if (stage) {
        await afterResolved(path, f);
      } else {
        dirty = false;
        toast("success", tr("conflicts.saved", { file: f }));
        await refreshAll(path);
      }
    } catch (err) {
      toastError(tr("conflicts.saveFailed"), err);
    } finally {
      saving = false;
    }
  }

  async function takeSide(side: "ours" | "theirs") {
    if (!target || saving) return;
    const { path, file: f } = target;
    if (!(await mayDiscard()) || target?.path !== path || target.file !== f) return;
    saving = true;
    try {
      const res = await tauri.resolveTakeSide(path, [f], side);
      if (!res.success) {
        toastError(tr(side === "ours" ? "conflicts.takeOurs" : "conflicts.takeTheirs"), res.message);
        return;
      }
      await afterResolved(path, f);
    } catch (err) {
      toastError(tr("conflicts.resolveFailed"), err);
    } finally {
      saving = false;
    }
  }

  async function mergeTool() {
    if (!target || saving) return;
    const { path, file: f } = target;
    if (!(await mayDiscard()) || target?.path !== path || target.file !== f) return;
    saving = true;
    toast("info", tr("conflicts.openingMergeTool", { file: f }));
    try {
      const res = await tauri.openMergeTool(path, f, $settings.external_merge_tool);
      if (!res.success) toastError(tr("conflicts.mergeTool"), res.message);
      await refreshAll(path);
      await refreshOperation(path);
      if (!((await readOperation(path))?.conflicts ?? []).some((c) => c.path === f)) {
        await afterResolved(path, f);
      } else {
        await load(path, f);
      }
    } catch (err) {
      toastError(tr("conflicts.mergeTool"), err);
    } finally {
      saving = false;
    }
  }

  function onKeydown(e: KeyboardEvent) {
    if (!visible || editMode) return;
    if (e.altKey && e.key === "ArrowDown") {
      e.preventDefault();
      goTo(current + 1);
    } else if (e.altKey && e.key === "ArrowUp") {
      e.preventDefault();
      goTo(current - 1);
    }
  }

  function linesOf(text: string | null): string[] {
    if (text === null) return [];
    const l = text.split("\n");
    if (l.length > 1 && l[l.length - 1] === "") l.pop();
    return l;
  }

  const sideText = $derived(
    tab === "ours" ? versions?.ours ?? null : tab === "theirs" ? versions?.theirs ?? null : versions?.base ?? null,
  );
  const oursLabel = $derived(st?.ours_label ?? $t("conflicts.ours"));
  const theirsLabel = $derived(st?.theirs_label ?? $t("conflicts.theirs"));
  const tabLabel = $derived(
    tab === "result" ? $t("conflicts.result") : tab === "ours" ? oursLabel : tab === "theirs" ? theirsLabel : $t("conflicts.base"),
  );

  const CHOICE_KEYS: Record<NonNullable<ConflictSegment["choice"]>, MessageKey> = {
    ours: "conflicts.choice.ours",
    theirs: "conflicts.choice.theirs",
    both: "conflicts.choice.both",
    "both-reversed": "conflicts.choice.bothReversed",
    base: "conflicts.choice.base",
  };
</script>

<svelte:window onkeydown={onKeydown} />

<Modal open={visible} title={$t("conflicts.resolveTitle", { file: file ?? "" })} onclose={close} width="min(1200px, 94vw)">
  <div class="resolver">
    <div class="toolbar">
      <div class="tabs" role="tablist" aria-label={$t("conflicts.versions")} use:roving={{ items: '[role="tab"]', orientation: "horizontal", current: ".active" }}>
        <button role="tab" class="tab" class:active={tab === "result"} aria-selected={tab === "result"} onclick={() => (tab = "result")}>{$t("conflicts.result")}</button>
        <button role="tab" class="tab" class:active={tab === "ours"} aria-selected={tab === "ours"} onclick={() => (tab = "ours")}>{oursLabel}</button>
        <button role="tab" class="tab" class:active={tab === "theirs"} aria-selected={tab === "theirs"} onclick={() => (tab = "theirs")}>{theirsLabel}</button>
        <button role="tab" class="tab" class:active={tab === "base"} aria-selected={tab === "base"} onclick={() => (tab = "base")}>{$t("conflicts.base")}</button>
      </div>
      <span class="spacer"></span>
      {#if tab === "result" && canEditResult && !editMode}
        <span class="counter" role="status">
          {#if conflictIdx.length === 0}
            {$t("conflicts.noMarkers")}
          {:else}
            {$t("conflicts.conflictOf", { n: current + 1, total: conflictIdx.length })}
            {#if unresolved > 0}<span class="unresolved">{$t("conflicts.unresolvedCount", { count: unresolved })}</span>{/if}
          {/if}
        </span>
        <button class="icon-btn" onclick={() => goTo(current - 1)} disabled={conflictIdx.length === 0} title={$t("conflicts.prevTitle")} aria-label={$t("conflicts.prev")}>
          <ChevronUp size={14} />
        </button>
        <button class="icon-btn" onclick={() => goTo(current + 1)} disabled={conflictIdx.length === 0} title={$t("conflicts.nextTitle")} aria-label={$t("conflicts.next")}>
          <ChevronDown size={14} />
        </button>
      {/if}
      {#if tab === "result" && canEditResult}
        <button class="btn small" onclick={toggleEdit} title={editMode ? $t("conflicts.backToView") : $t("conflicts.editAsText")}>
          {#if editMode}<Eye size={12} /> {$t("conflicts.view")}{:else}<Pencil size={12} /> {$t("conflicts.editText")}{/if}
        </button>
      {/if}
    </div>

    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="content" bind:this={scroller} role="tabpanel" aria-label={tabLabel} tabindex={editMode && tab === "result" ? -1 : 0}>
      {#if loading}
        <div class="notice"><Loader2 size={14} class="spinner" /> {$t("common.loading")}</div>
      {:else if loadError}
        <div class="notice error">{loadError}</div>
      {:else if versions}
        {#if tab === "result"}
          {#if noTextReason}
            <div class="notice">
              {$t("conflicts.noTextChoose", { reason: noTextReason })}
            </div>
          {:else if versions.merged === null}
            <div class="notice">
              {#if conflictInfo?.kind === "deleted_by_us"}
                {$t("conflicts.deletedOnSide", { side: oursLabel })}
              {:else if conflictInfo?.kind === "deleted_by_them"}
                {$t("conflicts.deletedOnSide", { side: theirsLabel })}
              {:else}
                {$t("conflicts.notInWorktree")}
              {/if}
              {$t("conflicts.keepOrDelete")}
            </div>
          {:else if editMode}
            <textarea class="editor" bind:value={editText} oninput={() => (dirty = true)} spellcheck="false" aria-label={$t("conflicts.resolvedContent")}></textarea>
          {:else}
            <div class="code">
              {#each segments as seg, si (si)}
                {#if seg.kind === "text"}
                  {#each seg.lines as line, li (li)}
                    <div class="line">{line || " "}</div>
                  {/each}
                {:else}
                  {@const ci = conflictIdx.indexOf(si)}
                  <div class="block" class:current={ci === current} class:resolved={seg.resolution !== null} data-conflict={ci}>
                    <div class="block-head">
                      <span class="block-title">{$t("conflicts.conflictN", { n: ci + 1 })}</span>
                      {#if seg.resolution !== null}
                        <span class="badge">{$t("conflicts.resolvedAs", { choice: seg.choice ? $t(CHOICE_KEYS[seg.choice]) : "" })}</span>
                        <span class="spacer"></span>
                        <button class="chip" onclick={() => undo(si)}><Undo2 size={11} /> {$t("conflicts.undo")}</button>
                      {:else}
                        <span class="spacer"></span>
                        {#if seg.ambiguous}
                          <span class="ambiguous">{$t("conflicts.ambiguous")}</span>
                          <button class="chip" onclick={toggleEdit}><Pencil size={11} /> {$t("conflicts.editText")}</button>
                        {:else}
                        <button class="chip ours" onclick={() => choose(si, "ours")} title={oursLabel}>{$t("conflicts.useOurs")}</button>
                        <button class="chip theirs" onclick={() => choose(si, "theirs")} title={theirsLabel}>{$t("conflicts.useTheirs")}</button>
                        <button class="chip" onclick={() => choose(si, "both")} title={$t("conflicts.bothTitle")}>{$t("conflicts.both")}</button>
                        <button class="chip" onclick={() => choose(si, "both-reversed")} title={$t("conflicts.bothReversedTitle")}>{$t("conflicts.bothReversed")}</button>
                        {#if seg.base}
                          <button class="chip" onclick={() => choose(si, "base")}>{$t("conflicts.base")}</button>
                        {/if}
                        {/if}
                      {/if}
                    </div>
                    {#if seg.resolution !== null}
                      {#each seg.resolution as line, li (li)}
                        <div class="line res">{line || " "}</div>
                      {:else}
                        <div class="line empty">{$t("conflicts.empty")}</div>
                      {/each}
                    {:else}
                      <div class="marker ours">{markerLabel(seg.markers.start) || $t("conflicts.oursLower")} — {oursLabel}</div>
                      {#each seg.ours as line, li (li)}
                        <div class="line ours">{line || " "}</div>
                      {/each}
                      {#if seg.base}
                        <div class="marker base">{$t("conflicts.baseLower")}</div>
                        {#each seg.base as line, li (li)}
                          <div class="line base">{line || " "}</div>
                        {/each}
                      {/if}
                      <div class="marker theirs">{markerLabel(seg.markers.end) || $t("conflicts.theirsLower")} — {theirsLabel}</div>
                      {#each seg.theirs as line, li (li)}
                        <div class="line theirs">{line || " "}</div>
                      {/each}
                    {/if}
                  </div>
                {/if}
              {/each}
            </div>
          {/if}
        {:else if noTextReason}
          <div class="notice">{noTextReason}.</div>
        {:else if sideText === null}
          <div class="notice">{$t("conflicts.notInVersion")}</div>
        {:else}
          <div class="code numbered">
            {#each linesOf(sideText) as line, i (i)}
              <div class="line"><span class="ln">{i + 1}</span>{line || " "}</div>
            {/each}
          </div>
        {/if}
      {/if}
    </div>

    <div class="footer">
      <button class="btn" onclick={() => takeSide("ours")} disabled={saving || !conflictInfo} title={$t("conflicts.resolveWholeWith", { side: oursLabel })}>
        {conflictInfo && !conflictInfo.has_ours ? $t("conflicts.takeOursDelete") : $t("conflicts.takeOurs")}
      </button>
      <button class="btn" onclick={() => takeSide("theirs")} disabled={saving || !conflictInfo} title={$t("conflicts.resolveWholeWith", { side: theirsLabel })}>
        {conflictInfo && !conflictInfo.has_theirs ? $t("conflicts.takeTheirsDelete") : $t("conflicts.takeTheirs")}
      </button>
      <button class="btn" onclick={mergeTool} disabled={saving} title={$t("conflicts.openInTheExternalTool")}>
        <Wrench size={12} /> {$t("conflicts.mergeTool")}
      </button>
      <span class="spacer"></span>
      {#if saving}<Loader2 size={14} class="spinner" />{/if}
      <button class="btn" onclick={close}>{$t("common.cancel")}</button>
      {#if canEditResult}
        <button class="btn" onclick={() => save(false)} disabled={saving || !dirty}>
          <Save size={12} /> {$t("common.save")}
        </button>
        <button class="btn primary" onclick={() => save(true)} disabled={saving}>
          <CheckCircle2 size={12} /> {$t("conflicts.saveAndResolve")}
        </button>
      {/if}
    </div>
  </div>
</Modal>

<style>
  .resolver {
    display: flex;
    flex-direction: column;
    gap: 10px;
    height: min(70vh, 760px);
  }

  .toolbar {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .tabs {
    display: flex;
    gap: 2px;
    border: 1px solid var(--color-border);
    border-radius: 5px;
    padding: 2px;
  }

  .tab {
    border: none;
    background: none;
    padding: 4px 10px;
    border-radius: 3px;
    color: var(--color-text-muted);
    font-size: 12px;
    cursor: pointer;
  }

  .tab.active {
    background: var(--color-surface-elevated);
    color: var(--color-text-primary);
  }

  .spacer {
    flex: 1;
  }

  .counter {
    font-size: 12px;
    color: var(--color-text-primary);
  }

  .unresolved {
    color: var(--color-diff-del-text);
  }

  .icon-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 24px;
    border: 1px solid var(--color-border);
    border-radius: 4px;
    background: var(--color-surface);
    color: var(--color-text-primary);
    cursor: pointer;
  }

  .content {
    flex: 1;
    min-height: 0;
    overflow: auto;
    border: 1px solid var(--color-border);
    border-radius: 4px;
    background: var(--color-bg);
  }

  .notice {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 16px;
    color: var(--color-text-muted);
    font-size: 12px;
  }

  .notice.error {
    color: var(--color-diff-del-text);
  }

  .code {
    font-family: var(--font-mono);
    font-size: var(--diff-font-size, 12px);
    line-height: 1.5;
    padding: 6px 0;
    min-width: max-content;
  }

  .line {
    white-space: pre;
    padding: 0 12px;
    color: var(--color-text-primary);
  }

  .ln {
    display: inline-block;
    width: 4ch;
    margin-right: 12px;
    text-align: right;
    color: var(--color-text-muted);
    user-select: none;
  }

  .line.ours {
    background: var(--color-diff-add-bg);
  }

  .line.theirs {
    background: var(--color-diff-hunk-bg);
  }

  .line.base {
    color: var(--color-text-muted);
  }

  .line.res {
    background: color-mix(in srgb, var(--color-diff-add-bg) 50%, transparent);
  }

  .line.empty {
    color: var(--color-text-muted);
    font-style: italic;
  }

  .block {
    margin: 4px 0;
    border-top: 1px solid var(--color-border);
    border-bottom: 1px solid var(--color-border);
    border-left: 3px solid var(--color-diff-del-text);
  }

  .block.resolved {
    border-left-color: var(--color-diff-add-text);
  }

  .block.current {
    box-shadow: inset 0 0 0 1px var(--ink-accent);
  }

  .block-head {
    position: sticky;
    left: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    background: var(--color-surface);
    font-family: var(--font-sans);
    font-size: 11px;
  }

  .block-title {
    font-weight: 600;
    color: var(--color-text-primary);
  }

  .ambiguous {
    color: var(--color-text-muted);
  }

  .badge {
    color: var(--color-diff-add-text);
  }

  .chip {
    display: flex;
    align-items: center;
    gap: 3px;
    padding: 2px 8px;
    border: 1px solid var(--color-border);
    border-radius: 10px;
    background: var(--color-surface-elevated);
    color: var(--color-text-primary);
    font-size: 11px;
    cursor: pointer;
  }

  .chip:hover {
    border-color: var(--ink-accent);
  }

  .chip.ours {
    border-color: var(--color-diff-add-text);
  }

  .chip.theirs {
    border-color: var(--ink-accent);
  }

  .marker {
    padding: 1px 12px;
    font-family: var(--font-sans);
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.3px;
    color: var(--color-text-muted);
  }

  .marker.ours {
    color: var(--color-diff-add-text);
  }

  .marker.theirs {
    color: var(--ink-accent);
  }

  .editor {
    width: 100%;
    height: 100%;
    box-sizing: border-box;
    border: none;
    padding: 8px 12px;
    background: var(--color-bg);
    color: var(--color-text-primary);
    font-family: var(--font-mono);
    font-size: var(--diff-font-size, 12px);
    line-height: 1.5;
    resize: none;
    white-space: pre;
  }

  .footer {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .btn {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 6px 12px;
    border: 1px solid var(--color-border);
    border-radius: 4px;
    background: var(--color-surface);
    color: var(--color-text-primary);
    font-size: 12px;
    cursor: pointer;
  }

  .btn.small {
    padding: 3px 8px;
    font-size: 11px;
  }

  .btn:hover:not(:disabled),
  .icon-btn:hover:not(:disabled) {
    background: var(--color-surface-elevated);
  }

  .btn.primary {
    background: var(--color-accent);
    border-color: var(--ink-accent);
    color: var(--color-on-accent);
    font-weight: 500;
  }

  .btn.primary:hover:not(:disabled) {
    background: var(--color-accent);
    filter: brightness(1.08);
  }

  .btn:disabled,
  .icon-btn:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .resolver :global(.spinner) {
    animation: cr-spin 1s linear infinite;
  }

  @keyframes cr-spin {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
  }
</style>
