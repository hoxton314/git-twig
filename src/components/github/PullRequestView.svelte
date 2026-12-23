<script lang="ts">
  import { ExternalLink, GitBranch, Loader2, Download, ChevronRight, ChevronDown, MessageSquare, RefreshCw } from "lucide-svelte";
  import { open as openUrl } from "@tauri-apps/plugin-shell";
  import { tick, untrack } from "svelte";
  import DiffHunk from "../diff/DiffHunk.svelte";
  import Markdown from "../shared/Markdown.svelte";
  import CiBadge from "./CiBadge.svelte";
  import CommentBox from "./CommentBox.svelte";
  import PrConversationView from "./PrConversation.svelte";
  import PrThreadView from "./PrThread.svelte";
  import ReviewBar from "./ReviewBar.svelte";
  import * as tauri from "../../lib/tauri";
  import { ciStatusFor, refreshCi } from "../../lib/stores/ci";
  import { diffViewMode } from "../../lib/stores/ui";
  import { settings } from "../../lib/stores/settings";
  import { refreshAll } from "../../lib/stores/graph";
  import { toast, toastError } from "../../lib/stores/toasts";
  import {
    anchorOf,
    boxKey,
    clearSubmitted,
    draftAnchor,
    draftFromBox,
    draftOf,
    isOnLine,
    lineComment,
    placeThreads,
    prKey,
    reanchor,
    rememberText,
    reopenBoxes,
    reviewDrafts,
    unsentKeys,
    unsentText,
    updateDraft,
    type DraftComment,
  } from "../../lib/stores/prReview";
  import type { DiffLine } from "../../lib/types/git";
  import type {
    HostedRemote,
    PrConversation,
    PrDetail,
    PrFile,
    PrSummary,
    PrThread,
    ReviewEvent,
  } from "../../lib/types/hosting";
  import { relativeTime, reviewLabel, stateLabel, markers, segments } from "./prFormat";
  import { t, tr, type MessageKey } from "../../lib/i18n";
  import StatusBadge from "../shared/StatusBadge.svelte";
  import { roving } from "../../lib/a11y/roving";

  interface Props {
    repoPath: string;
    remote: HostedRemote;
    summary: PrSummary;
    /** Changes when the user asks for a refresh. */
    refreshCount?: number;
    /** A review was submitted: the list may show an outdated review state. */
    onreviewed?: () => void;
  }

  let { repoPath, remote, summary, refreshCount = 0, onreviewed }: Props = $props();

  type Tab = "conversation" | "files" | "checks";
  let tab = $state<Tab>("conversation");

  let detail = $state<PrDetail | null>(null);
  let detailError = $state("");
  let loadingDetail = $state(false);

  let conversation = $state<PrConversation | null>(null);
  let conversationError = $state("");

  let files = $state<PrFile[] | null>(null);
  let filesError = $state("");
  let loadingFiles = $state(false);
  let filesRequest: Promise<void> | null = null;
  let collapsed = $state<Set<string>>(new Set());

  let checkingOut = $state(false);

  const shown = $derived(detail?.summary ?? summary);

  // Sequence guard: switching PRs quickly must not show stale results.
  let seq = 0;

  // Re-load only when a different PR (or remote) is selected — not when the
  // list refreshes and hands us a new object for the same PR.
  const selection = $derived(`${remote.remote_name}#${summary.number}`);
  $effect(() => {
    void selection;
    untrack(() => reset());
  });

  let seenRefresh = untrack(() => refreshCount);
  $effect(() => {
    if (refreshCount === seenRefresh) return;
    seenRefresh = refreshCount;
    untrack(() => {
      seq++;
      detailError = "";
      forgetFiles();
      loadDetail();
      loadConversation();
      if (tab === "files") loadFiles();
    });
  });

  function reset() {
    seq++;
    detail = null;
    detailError = "";
    conversation = null;
    forgetFiles();
    editing = null;
    composing = new Set();
    collapsed = new Set();
    tab = "conversation";
    loadDetail();
    loadConversation();
  }

  function forgetFiles() {
    files = null;
    filesError = "";
    filesRequest = null;
    // A request that is still running no longer clears it (see `seq`).
    loadingFiles = false;
  }

  async function loadDetail() {
    const my = seq;
    loadingDetail = true;
    try {
      const d = await tauri.hostingGetPr(repoPath, remote.remote_name, summary.number);
      if (my !== seq) return;
      detail = d;
    } catch (err) {
      if (my !== seq) return;
      detailError = String(err);
    } finally {
      if (my === seq) loadingDetail = false;
    }
  }

  let conversationSeq = 0;

  /** Keeps what is shown until the answer arrives. */
  async function loadConversation() {
    // Only the last request counts: each action asks for a fresh state.
    const my = ++conversationSeq;
    conversationError = "";
    try {
      const c = await tauri.hostingPrConversation(repoPath, remote.remote_name, summary.number);
      if (my === conversationSeq) conversation = c;
    } catch (err) {
      if (my === conversationSeq) conversationError = String(err);
    }
  }

  function loadFiles(): Promise<void> {
    if (files) return Promise.resolve();
    return (filesRequest ??= fetchFiles());
  }

  async function fetchFiles() {
    const my = seq;
    loadingFiles = true;
    filesError = "";
    try {
      // Comments refer to a commit: the head has to be the one of this diff.
      const [d, f] = await Promise.all([
        tauri.hostingGetPr(repoPath, remote.remote_name, summary.number),
        tauri.hostingPrFiles(repoPath, remote.remote_name, summary.number),
      ]);
      if (my !== seq) return;
      detail = d;
      files = f;
      const boxes = `${key}|line|`;
      const { open, moved } = reopenBoxes(unsentKeys(boxes), f);
      composing = new Set(open);
      const typed = moved.map((k) => draftFromBox(k, unsentText(boxes + k)));
      updateDraft(key, (d) => ({ ...d, comments: reanchor([...d.comments, ...typed], f).comments }));
      moved.forEach((k) => rememberText(boxes + k, ""));
      // Big PRs start collapsed so the view stays responsive.
      if (f.length > 25) collapsed = new Set(f.map((x) => x.path));
    } catch (err) {
      if (my !== seq) return;
      filesError = String(err);
      filesRequest = null;
    } finally {
      if (my === seq) loadingFiles = false;
    }
  }

  // ── Review ─────────────────────────────────────────────────────────
  const key = $derived(prKey(remote, summary.number));
  const draft = $derived(draftOf($reviewDrafts, key));
  const threads = $derived(conversation?.threads ?? []);
  /** Drafts on lines that are no longer in the diff. */
  const lost = $derived(files ? reanchor(draft.comments, files).lost : []);
  const canReview = $derived(shown.state === "open" || draft.comments.length > 0 || !!draft.body);
  const commentOnly = $derived(shown.state !== "open" || (!!conversation?.viewer_is_author && remote.provider !== "gitlab"));

  /** Lines with an open comment box, as `boxKey`s. */
  let composing = $state<Set<string>>(new Set());
  /** Id of the draft being edited. */
  let editing = $state<string | null>(null);

  function compose(path: string, line: DiffLine, open: boolean) {
    const next = new Set(composing);
    if (open) next.add(boxKey(path, line));
    else next.delete(boxKey(path, line));
    composing = next;
  }

  /** Run something that changes the conversation, then show the result. */
  async function act(failed: MessageKey, run: () => Promise<unknown>): Promise<boolean> {
    const my = seq;
    try {
      await run();
    } catch (err) {
      toastError(tr(failed), err);
      return false;
    }
    if (my === seq) await loadConversation();
    return true;
  }

  const comment = (text: string) =>
    act("prs.commentFailed", () => tauri.hostingAddPrComment(repoPath, remote.remote_name, summary.number, text));
  const reply = (thread: PrThread, text: string) =>
    act("prs.commentFailed", () => tauri.hostingReplyPrThread(repoPath, remote.remote_name, summary.number, thread.id, text));
  const resolve = (thread: PrThread, resolved: boolean) =>
    act("prs.resolveFailed", () => tauri.hostingResolvePrThread(repoPath, remote.remote_name, summary.number, thread.id, resolved));

  function addToReview(file: PrFile, line: DiffLine, text: string): boolean {
    updateDraft(key, (d) => ({ ...d, comments: [...d.comments, lineComment(file, line, text)] }));
    compose(file.path, line, false);
    return true;
  }

  async function commentNow(file: PrFile, line: DiffLine, text: string): Promise<boolean> {
    const my = seq;
    const { id: _, text: __, ...single } = lineComment(file, line, text);
    const ok = await act("prs.commentFailed", () =>
      tauri.hostingSubmitPrReview(repoPath, remote.remote_name, summary.number, {
        event: "comment",
        body: "",
        head_sha: shown.head_sha,
        comments: [single],
      }),
    );
    if (ok && my === seq) compose(file.path, line, false);
    return ok;
  }

  function editDraft(id: string, body: string): boolean {
    updateDraft(key, (d) => ({ ...d, comments: d.comments.map((c) => (c.id === id ? { ...c, body } : c)) }));
    editing = null;
    return true;
  }

  function removeDraft(id: string) {
    rememberText(`${key}|draft|${id}`, "");
    updateDraft(key, (d) => ({ ...d, comments: d.comments.filter((c) => c.id !== id) }));
  }

  function moveToSummary(c: DraftComment) {
    const quoted = `\`${c.path}\`: ${c.body}`;
    updateDraft(key, (d) => ({ body: d.body ? `${d.body}\n\n${quoted}` : quoted, comments: d.comments.filter((x) => x.id !== c.id) }));
  }

  async function submitReview(event: ReviewEvent): Promise<boolean> {
    const my = seq;
    if (draft.comments.length) {
      // New commits may have moved the lines since the drafts were written.
      await loadFiles();
      if (my !== seq) return false;
      if (!files || lost.length) {
        selectTab("files");
        if (lost.length) toast("warning", tr("prs.lostDrafts"));
        return false;
      }
    }
    const [target, sent] = [key, draft];
    const ok = await act("prs.reviewFailed", async () => {
      const note = await tauri.hostingSubmitPrReview(repoPath, remote.remote_name, summary.number, {
        event,
        body: sent.body.trim(),
        head_sha: shown.head_sha,
        comments: sent.comments.map(({ id: _, text: __, ...c }) => c),
      });
      clearSubmitted(target, sent);
      if (note) toast("warning", note);
      else toast("success", tr("prs.reviewSubmitted"));
    });
    if (ok) onreviewed?.();
    return ok;
  }

  let root = $state<HTMLElement | null>(null);

  async function showThread(thread: PrThread) {
    const my = seq;
    selectTab("files");
    await loadFiles();
    if (my !== seq || !thread.path) return;
    if (collapsed.has(thread.path)) toggleFile(thread.path);
    await tick();
    root?.querySelector(`.file [data-thread="${CSS.escape(thread.id)}"]`)?.scrollIntoView({ block: "center" });
  }

  function selectTab(next: Tab) {
    tab = next;
    if (next === "files") loadFiles();
  }

  function toggleFile(path: string) {
    const next = new Set(collapsed);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    collapsed = next;
  }

  async function checkout() {
    if (checkingOut) return;
    checkingOut = true;
    try {
      const res = await tauri.hostingCheckoutPr(repoPath, remote.remote_name, summary.number);
      refreshAll(repoPath);
      if (res.success) toast("success", res.message, { title: `#${summary.number}` });
      else toast("error", res.message, { title: tr("prs.checkoutFailed") });
    } catch (err) {
      toastError(tr("prs.checkoutFailed"), err);
    } finally {
      checkingOut = false;
    }
  }

  const entryCount = $derived(conversation ? threads.length + conversation.comments.length + conversation.reviews.length : 0);
  const ci = $derived(ciStatusFor(summary.head_sha, repoPath, remote.remote_name));
  const checks = $derived($ci.status?.checks ?? []);
  const reviewText = $derived(reviewLabel(summary.review_state));
  const prSign = $derived(remote.provider === "gitlab" ? "!" : "#");

  const CHECK_ICON: Record<string, string> = { success: "✓", failure: "✗", pending: "●", neutral: "–" };
  const CHECK_STATE: Record<string, MessageKey> = {
    success: "prs.checkPassed",
    failure: "prs.checkFailed",
    pending: "prs.checkRunning",
    neutral: "prs.checkNeutral",
  };
  const checkState = (state: string) => (CHECK_STATE[state] ? $t(CHECK_STATE[state]) : state);
</script>

{#snippet threadView(thread: PrThread)}
  <PrThreadView {thread} memo="{key}|thread|{thread.id}" onreply={(text) => reply(thread, text)} onresolve={(resolved) => resolve(thread, resolved)} />
{/snippet}

{#snippet draftView(c: DraftComment)}
  <div class="draft">
    <div class="draft-head">
      <span class="tag">{$t("prs.draftComment")}</span>
      <button class="link" onclick={() => (editing = c.id)}>{$t("common.edit")}</button>
      <button class="link" onclick={() => removeDraft(c.id)}>{$t("common.delete")}</button>
      {#if lost.includes(c)}<button class="link" onclick={() => moveToSummary(c)}>{$t("prs.moveToSummary")}</button>{/if}
    </div>
    {#if editing === c.id}
      <CommentBox memo="{key}|draft|{c.id}" initial={c.body} placeholder={$t("prs.lineCommentPlaceholder")} submitLabel={$t("common.save")} onsubmit={(text) => editDraft(c.id, text)} oncancel={() => (editing = null)} focus />
    {:else}
      <Markdown source={c.body} />
    {/if}
  </div>
{/snippet}

<div class="pr-view" bind:this={root}>
  <div class="pr-header">
    <div class="title-row">
      <h3 class="pr-title">{shown.title} <span class="pr-num">{prSign}{shown.number}</span></h3>
    </div>
    <div class="meta-row">
      <span class="state-pill {shown.draft && shown.state === 'open' ? 'draft' : shown.state}">
        {shown.draft && shown.state === "open" ? $t("prs.draft") : stateLabel(shown.state)}
      </span>
      <span class="meta">
        {#each segments($t("prs.wantsToMerge", markers("author", "head", "base"))) as seg}{#if seg.param === "author"}<strong>{shown.author}</strong>{:else if seg.param === "head"}<code class="ref">{shown.head_repo ? `${shown.head_repo}:` : ""}{shown.head_ref}</code>{:else if seg.param === "base"}<code class="ref">{shown.base_ref}</code>{:else}{seg.text}{/if}{/each}
      </span>
    </div>
    <div class="meta-row secondary">
      <span>{$t("prs.opened", { time: relativeTime(shown.created_at) })}</span>
      <span>· {$t("prs.updated", { time: relativeTime(shown.updated_at) })}</span>
      {#if reviewText}
        <span class="review {summary.review_state}">· {reviewText}</span>
      {/if}
      {#if detail?.mergeable_state}
        <span>· {$t("prs.mergeState", { state: detail.mergeable_state })}</span>
      {/if}
      {#if detail?.additions != null}
        <span>· <span class="add">+{detail.additions}</span> <span class="del">−{detail.deletions ?? 0}</span></span>
      {/if}
    </div>
    {#if shown.labels.length}
      <div class="labels">
        {#each shown.labels as l (l.name)}
          <span class="label" style={l.color ? `--label-color: #${l.color}` : ""}>{l.name}</span>
        {/each}
      </div>
    {/if}
    <div class="actions">
      <button class="btn" onclick={checkout} disabled={checkingOut} title={remote.provider === "gitlab" ? $t("prs.checkoutTitleMr", { number: shown.number }) : $t("prs.checkoutTitlePr", { number: shown.number })}>
        {#if checkingOut}<Loader2 size={13} class="spinner" />{:else}<Download size={13} />{/if}
        <span>{$t("prs.checkout")}</span>
      </button>
      <button class="btn" onclick={() => openUrl(shown.html_url)} title={$t("prs.openInBrowser")}>
        <ExternalLink size={13} />
        <span>{$t("prs.openInBrowser")}</span>
      </button>
    </div>
  </div>

  <div class="tabs" role="tablist" aria-label={shown.title} use:roving={{ items: '[role="tab"]', orientation: "horizontal", current: ".active" }}>
    <button class="tab" class:active={tab === "conversation"} role="tab" aria-selected={tab === "conversation"} onclick={() => selectTab("conversation")}>{$t("prs.tabConversation")}{#if entryCount}{"\u00a0"}<span class="count">{entryCount}</span>{/if}</button>
    <button class="tab" class:active={tab === "files"} role="tab" aria-selected={tab === "files"} onclick={() => selectTab("files")}>
      {$t("prs.tabFiles")}{#if detail?.changed_files != null}{"\u00a0"}<span class="count">{detail.changed_files}</span>{/if}
    </button>
    <button class="tab" class:active={tab === "checks"} role="tab" aria-selected={tab === "checks"} onclick={() => selectTab("checks")}>
      {$t("prs.tabChecks")} <CiBadge sha={summary.head_sha} {repoPath} remote={remote.remote_name} />
    </button>
  </div>

  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="tab-body" role="tabpanel" tabindex="0" aria-label={$t(tab === "conversation" ? "prs.tabConversation" : tab === "files" ? "prs.tabFiles" : "prs.tabChecks")}>
    {#if tab === "conversation"}
      {#if loadingDetail}
        <div class="placeholder"><Loader2 size={16} class="spinner" /> {$t("common.loading")}</div>
      {:else if detailError}
        <div class="error" role="alert">{detailError}</div>
      {:else if detail && detail.body.trim()}
        <Markdown source={detail.body} />
      {:else if detail}
        <div class="placeholder">{$t("prs.noDescription")}</div>
      {/if}
      {#if conversationError}
        <div class="error conversation-error">{$t("prs.conversationFailed")} {conversationError}</div>
      {/if}
      {#if conversation}
        <PrConversationView {conversation} memo={key} oncomment={comment} onreply={reply} onresolve={resolve} onopen={showThread} />
      {:else if !conversationError && !loadingDetail}
        <div class="placeholder"><Loader2 size={16} class="spinner" /> {$t("prs.loadingConversation")}</div>
      {/if}
    {:else if tab === "files"}
      {#if loadingFiles}
        <div class="placeholder"><Loader2 size={16} class="spinner" /> {$t("prs.loadingFiles")}</div>
      {:else if filesError}
        <div class="error" role="alert">{filesError}</div>
      {:else if files && files.length === 0}
        <div class="placeholder">{$t("prs.noFiles")}</div>
      {:else if files}
        {#if lost.length}
          <div class="lost">
            <div>{$t("prs.lostDrafts")}</div>
            {#each lost as c (c.id)}
              <code>{c.path}</code>
              {@render draftView(c)}
            {/each}
          </div>
        {/if}
        {#each files as f (f.path + (f.old_path ?? ""))}
          {@const { placed, loose } = placeThreads(f, threads)}
          {@const drafts = draft.comments.filter((c) => c.path === f.path && !lost.includes(c))}
          {@const talk = placed.length + loose.length + drafts.length}
          <div class="file">
            <button class="file-header" onclick={() => toggleFile(f.path)} aria-expanded={!collapsed.has(f.path)}>
              {#if collapsed.has(f.path)}<ChevronRight size={13} />{:else}<ChevronDown size={13} />{/if}
              <StatusBadge status={f.status} small />
              <span class="file-path" title={f.path}>
                {#if f.old_path}<span class="old-path">{f.old_path} → </span>{/if}{f.path}
              </span>
              {#if talk}<span class="talk" role="img" aria-label={$t("prs.commentsInFile", { count: talk })} title={$t("prs.commentsInFile", { count: talk })}><MessageSquare size={11} /> {talk}</span>{/if}
              <span class="file-stats"><span class="add">+{f.additions}</span> <span class="del">−{f.deletions}</span></span>
            </button>
            {#if !collapsed.has(f.path)}
              {#if loose.length}
                <div class="loose">{#each loose as thread (thread.id)}{@render threadView(thread)}{/each}</div>
              {/if}
              <div class="file-diff">
                {#if f.patch_missing}
                  <div class="placeholder small">{$t("prs.diffUnavailable")}</div>
                {:else if f.hunks.length === 0}
                  <div class="placeholder small">{$t("prs.noTextualChanges")}</div>
                {:else}
                  {#each f.hunks as hunk, hi (hi)}
                    <DiffHunk
                      {hunk}
                      mode={$diffViewMode}
                      tabSize={$settings.tab_size}
                      wrap={$settings.word_wrap_in_diffs}
                      oncomment={(line) => compose(f.path, line, true)}
                      hasBelow={(line) =>
                        composing.has(boxKey(f.path, line)) ||
                        placed.some((x) => isOnLine(x, line)) ||
                        drafts.some((c) => draftAnchor(c) === anchorOf(line))}
                    >
                      {#snippet below(line)}
                        <div class="line-talk">
                          {#each placed.filter((x) => isOnLine(x, line)) as thread (thread.id)}{@render threadView(thread)}{/each}
                          {#each drafts.filter((c) => draftAnchor(c) === anchorOf(line)) as c (c.id)}{@render draftView(c)}{/each}
                          {#if composing.has(boxKey(f.path, line))}
                            <CommentBox
                              memo="{key}|line|{boxKey(f.path, line)}"
                              placeholder={$t("prs.lineCommentPlaceholder")}
                              submitLabel={$t("prs.addToReview")}
                              onsubmit={(text) => addToReview(f, line, text)}
                              secondaryLabel={$t("prs.commentNow")}
                              onsecondary={(text) => commentNow(f, line, text)}
                              oncancel={() => compose(f.path, line, false)}
                              focus
                            />
                          {/if}
                        </div>
                      {/snippet}
                    </DiffHunk>
                  {/each}
                {/if}
              </div>
            {/if}
          </div>
        {/each}
      {/if}
    {:else}
      <div class="checks-head">
        <span class="muted">Head <code>{summary.head_sha.slice(0, 8)}</code></span>
        <button class="icon-btn" title={$t("prs.refreshChecks")} aria-label={$t("prs.refreshChecks")} onclick={() => refreshCi(summary.head_sha, repoPath, remote.remote_name, true)}>
          <RefreshCw size={13} />
        </button>
      </div>
      {#if $ci.loading && !$ci.status}
        <div class="placeholder"><Loader2 size={16} class="spinner" /> {$t("prs.loadingChecks")}</div>
      {:else if $ci.error}
        <div class="error">{$ci.error}</div>
      {:else if checks.length === 0}
        <div class="placeholder">{$t("prs.noChecks")}</div>
      {:else}
        <ul class="checks">
          {#each checks as c, ci_i (ci_i)}
            <li class="check">
              <span class="check-icon {c.state}" role="img" aria-label={checkState(c.state)} title={checkState(c.state)}>{CHECK_ICON[c.state]}</span>
              <span class="check-name">{c.name}</span>
              {#if c.description}<span class="check-desc">{c.description}</span>{/if}
              {#if c.url}
                {@const url = c.url}
                <button class="icon-btn" title={$t("prs.openDetails")} aria-label={$t("prs.openDetailsFor", { name: c.name })} onclick={() => openUrl(url)}>
                  <ExternalLink size={12} />
                </button>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  </div>
  {#if canReview}
    {#key key}
      <ReviewBar {draft} {commentOnly} blocked={!!conversation?.has_pending_review} onbody={(body) => updateDraft(key, (d) => ({ ...d, body }))} onsubmit={submitReview} />
    {/key}
  {/if}
  <div class="footer-hint"><GitBranch size={11} /> {#each segments($t("github.via", { project: remote.project_path, ...markers("remote") })) as seg}{#if seg.param === "remote"}<code>{remote.remote_name}</code>{:else}{seg.text}{/if}{/each}</div>
</div>

<style>
  .pr-view {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-width: 0;
  }

  .pr-header {
    padding: 0 0 12px;
    border-bottom: 1px solid var(--color-border);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .pr-title {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    color: var(--color-text-primary);
    word-break: break-word;
  }

  .pr-num {
    color: var(--color-text-muted);
    font-weight: 400;
  }

  .meta-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--color-text-primary);
  }

  .meta-row.secondary {
    gap: 4px;
    color: var(--color-text-muted);
    font-size: 11px;
  }

  .ref {
    font-family: var(--font-mono);
    font-size: 11px;
    padding: 1px 5px;
    border-radius: 3px;
    background: var(--color-surface-elevated);
    color: var(--ink-accent);
  }

  .state-pill {
    font-size: 11px;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 10px;
    border: 1px solid currentColor;
  }

  .state-pill.open {
    color: var(--color-diff-add-text);
  }

  .state-pill.closed {
    color: var(--color-diff-del-text);
  }

  .state-pill.merged {
    color: var(--ink-accent-secondary);
  }

  .state-pill.draft {
    color: var(--color-text-muted);
  }

  .review.approved {
    color: var(--color-diff-add-text);
  }

  .review.changes_requested {
    color: var(--color-diff-del-text);
  }

  .add {
    color: var(--color-diff-add-text);
  }

  .del {
    color: var(--color-diff-del-text);
  }

  .labels {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .label {
    --label-color: var(--color-text-muted);
    font-size: 10px;
    padding: 1px 7px;
    border-radius: 10px;
    border: 1px solid var(--label-color);
    color: var(--color-text-primary);
  }

  .actions {
    display: flex;
    gap: 8px;
    margin-top: 4px;
  }

  .btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 5px 10px;
    border: 1px solid var(--color-border);
    border-radius: 4px;
    background: var(--color-surface-elevated);
    color: var(--color-text-primary);
    font-size: 12px;
    cursor: pointer;
  }

  .btn:hover:not(:disabled) {
    border-color: var(--ink-accent);
  }

  .btn:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .tabs {
    display: flex;
    gap: 2px;
    border-bottom: 1px solid var(--color-border);
    padding-top: 8px;
  }

  .tab {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 6px 12px;
    border: none;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: var(--color-text-muted);
    font-size: 12px;
    cursor: pointer;
  }

  .tab:hover {
    color: var(--color-text-primary);
  }

  .tab.active {
    color: var(--color-text-primary);
    border-bottom-color: var(--ink-accent);
  }

  .count {
    font-size: 10px;
    padding: 0 5px;
    border-radius: 8px;
    background: var(--color-surface-elevated);
  }

  .tab-body {
    flex: 1;
    /* Not auto: WebKit keeps the old width when a scrollbar appears after loading. */
    overflow-y: scroll;
    padding: 12px 0;
    min-height: 0;
  }

  /* A short window or a large zoom: the header scrolls away with the rest. */
  @media (max-height: 640px) {
    .pr-view { overflow-y: scroll; }
    .tab-body { flex: 1 0 240px; }
  }

  .placeholder {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 16px 4px;
    color: var(--color-text-muted);
    font-size: 12px;
  }

  .placeholder.small {
    padding: 8px 12px;
  }

  .error {
    padding: 8px 12px;
    border-radius: 4px;
    background: var(--color-diff-del-bg);
    color: var(--color-diff-del-text);
    font-size: 12px;
    word-break: break-word;
  }

  .conversation-error {
    margin-top: 12px;
  }

  .line-talk,
  .loose,
  .lost {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .loose {
    padding: 8px 12px;
    border-top: 1px solid var(--color-border);
  }

  .lost {
    margin-bottom: 8px;
    padding: 8px 12px;
    border: 1px solid var(--color-lane-2);
    border-radius: 6px;
    font-size: 12px;
  }

  .draft {
    padding: 8px 10px;
    border: 1px dashed var(--ink-accent);
    border-radius: 6px;
  }

  .draft-head {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 4px;
  }

  .tag {
    padding: 0 6px;
    border: 1px solid var(--ink-accent);
    border-radius: 8px;
    color: var(--ink-accent);
    font-size: 10px;
  }

  .link {
    padding: 0;
    border: none;
    background: none;
    color: var(--ink-accent);
    font-size: 11px;
    cursor: pointer;
  }

  .link:hover {
    text-decoration: underline;
  }

  .talk {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    flex-shrink: 0;
    color: var(--ink-accent);
    font-size: 11px;
  }

  .file {
    border: 1px solid var(--color-border);
    border-radius: 6px;
    margin-bottom: 8px;
    overflow: hidden;
  }

  .file-header {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    padding: 6px 10px;
    border: none;
    background: var(--color-surface-elevated);
    color: var(--color-text-primary);
    font-size: 12px;
    text-align: left;
    cursor: pointer;
  }

  .file-path {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-mono);
    font-size: 11px;
  }

  .old-path {
    color: var(--color-text-muted);
  }

  .file-stats {
    font-family: var(--font-mono);
    font-size: 11px;
    flex-shrink: 0;
  }

  .file-diff {
    font-size: var(--diff-font-size);
    overflow-x: auto;
    background: var(--color-bg);
  }

  .checks-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 8px;
    font-size: 11px;
  }

  .muted {
    color: var(--color-text-muted);
  }

  .muted code {
    font-family: var(--font-mono);
  }

  .checks {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .check {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 4px;
    border-bottom: 1px solid var(--color-border);
    font-size: 12px;
  }

  .check-icon {
    width: 14px;
    text-align: center;
    font-weight: 700;
  }

  .check-icon.success { color: var(--color-diff-add-text); }
  .check-icon.failure { color: var(--color-diff-del-text); }
  .check-icon.pending { color: var(--ink-lane-2); }
  .check-icon.neutral { color: var(--color-text-muted); }

  .check-name {
    color: var(--color-text-primary);
    font-weight: 500;
  }

  .check-desc {
    flex: 1;
    min-width: 0;
    color: var(--color-text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-left: auto;
    width: 24px;
    height: 24px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--color-text-muted);
    cursor: pointer;
  }

  .icon-btn:hover {
    background: var(--color-surface-elevated);
    color: var(--color-text-primary);
  }

  .footer-hint {
    display: flex;
    align-items: center;
    gap: 4px;
    padding-top: 6px;
    border-top: 1px solid var(--color-border);
    font-size: 10px;
    color: var(--color-text-muted);
  }

  .footer-hint code {
    font-family: var(--font-mono);
  }

  :global(.spinner) {
    animation: spin 1s linear infinite;
  }

  @keyframes spin {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
  }
</style>
