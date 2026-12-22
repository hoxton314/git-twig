<script lang="ts">
  import Markdown from "../shared/Markdown.svelte";
  import CommentBox from "./CommentBox.svelte";
  import { relativeTime } from "./prFormat";
  import { unsentText } from "../../lib/stores/prReview";
  import type { PrThread } from "../../lib/types/hosting";
  import { t } from "../../lib/i18n";

  interface Props {
    thread: PrThread;
    memo: string;
    onreply: (text: string) => Promise<boolean>;
    onresolve: (resolved: boolean) => Promise<boolean>;
    /** Show the file and line, leading to them when `onopen` is given. */
    location?: boolean;
    onopen?: () => void;
  }

  let { thread, memo, onreply, onresolve, location = false, onopen }: Props = $props();

  // Resolved threads start folded, as on the websites.
  let expanded = $state<boolean | null>(null);
  const open = $derived(expanded ?? !thread.resolved);
  // svelte-ignore state_referenced_locally
  let replying = $state(!!unsentText(memo));
  let busy = $state(false);

  const place = $derived(thread.path ? thread.path + (thread.line ? `:${thread.line}` : "") : "");
  /** The commented line and what precedes it. */
  const context = $derived(
    (thread.diff_hunk ?? "").replace(/\n$/, "").split("\n").filter((l, i) => l && !(i === 0 && l.startsWith("@@"))).slice(-4),
  );

  async function resolve() {
    busy = true;
    try {
      if (await onresolve(!thread.resolved)) expanded = null;
    } finally {
      busy = false;
    }
  }

  async function reply(text: string) {
    const ok = await onreply(text);
    if (ok) replying = false;
    return ok;
  }
</script>

<div class="thread" class:resolved={thread.resolved} data-thread={thread.id}>
  {#if (location && place) || thread.resolved || thread.outdated}
    <div class="head">
      {#if location && place}
        {#if onopen}<button class="place" title={$t("prs.showInFiles")} onclick={onopen}>{place}</button>{:else}<span class="place">{place}</span>{/if}
      {/if}
      {#if thread.outdated}<span class="tag">{$t("prs.outdated")}</span>{/if}
      {#if thread.resolved}
        <span class="tag done">{$t("prs.resolved")}</span>
        <button class="link" aria-expanded={open} onclick={() => (expanded = !open)}>
          {open ? $t("prs.hideThread") : $t("prs.showThread", { count: thread.comments.length })}
        </button>
      {/if}
    </div>
  {/if}
  {#if open}
    {#if location && context.length}
      <pre class="context">{#each context as l, i (i)}<span class:add={l[0] === "+"} class:del={l[0] === "-"}>{l}</span>{/each}</pre>
    {/if}
    {#each thread.comments as c (c.id)}
      <div class="comment">
        <div class="by"><strong>{c.author}</strong> <span title={c.created_at}>· {relativeTime(c.created_at)}</span></div>
        <Markdown source={c.body} />
      </div>
    {/each}
    {#if replying}
      <CommentBox {memo} placeholder={$t("prs.replyPlaceholder")} submitLabel={$t("prs.reply")} onsubmit={reply} oncancel={() => (replying = false)} focus />
    {:else if thread.can_reply || thread.can_resolve}
      <div class="actions">
        {#if thread.can_reply}<button class="link" onclick={() => (replying = true)}>{$t("prs.reply")}</button>{/if}
        {#if thread.can_resolve}<button class="link" onclick={resolve} disabled={busy}>{thread.resolved ? $t("prs.unresolve") : $t("prs.resolve")}</button>{/if}
      </div>
    {/if}
  {/if}
</div>

<style>
  .thread {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px 10px;
    border: 1px solid var(--color-border);
    border-radius: 6px;
    background: var(--color-surface);
    font-size: 12px;
  }

  .thread:not(.resolved) {
    border-left: 3px solid var(--color-accent);
  }

  .head,
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .place {
    min-width: 0;
    padding: 0;
    border: none;
    background: none;
    color: var(--color-text-muted);
    font-family: var(--font-mono);
    font-size: 11px;
    text-align: left;
    overflow-wrap: anywhere;
  }

  button.place,
  .link {
    color: var(--color-accent);
    cursor: pointer;
  }

  .link {
    padding: 0;
    border: none;
    background: none;
    font-size: 11px;
  }

  button.place:hover,
  .link:hover:not(:disabled) {
    text-decoration: underline;
  }

  .link:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .tag {
    padding: 0 6px;
    border: 1px solid var(--color-border);
    border-radius: 8px;
    color: var(--color-text-muted);
    font-size: 10px;
  }

  .tag.done {
    color: var(--color-diff-add-text);
  }

  .context {
    margin: 0;
    padding: 4px 0;
    border-radius: 4px;
    background: var(--color-bg);
    font-family: var(--font-mono);
    font-size: 11px;
    overflow-x: auto;
  }

  .context span {
    display: block;
    padding: 0 8px;
  }

  .context .add {
    background: var(--color-diff-add-bg);
    color: var(--color-diff-add-text);
  }

  .context .del {
    background: var(--color-diff-del-bg);
    color: var(--color-diff-del-text);
  }

  .by {
    margin-bottom: 2px;
    color: var(--color-text-muted);
    font-size: 11px;
  }

  .by strong {
    color: var(--color-text-primary);
  }
</style>
