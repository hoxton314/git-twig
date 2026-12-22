<script lang="ts">
  import Markdown from "../shared/Markdown.svelte";
  import CommentBox from "./CommentBox.svelte";
  import PrThreadView from "./PrThread.svelte";
  import { markers, relativeTime, segments } from "./prFormat";
  import type { PrComment, PrConversation, PrReview, PrThread } from "../../lib/types/hosting";
  import { t, type MessageKey } from "../../lib/i18n";

  interface Props {
    conversation: PrConversation;
    /** Prefix for the text kept in comment boxes. */
    memo: string;
    oncomment: (text: string) => Promise<boolean>;
    onreply: (thread: PrThread, text: string) => Promise<boolean>;
    onresolve: (thread: PrThread, resolved: boolean) => Promise<boolean>;
    onopen: (thread: PrThread) => void;
  }

  let { conversation, memo, oncomment, onreply, onresolve, onopen }: Props = $props();

  type Entry = { key: string; at: string } & (
    | { kind: "comment"; comment: PrComment }
    | { kind: "review"; review: PrReview }
    | { kind: "thread"; thread: PrThread }
  );

  const entries = $derived.by((): Entry[] => {
    const all: Entry[] = [
      ...conversation.comments.map((comment): Entry => ({ kind: "comment", key: `c${comment.id}`, at: comment.created_at, comment })),
      ...conversation.reviews.map((review): Entry => ({ kind: "review", key: `r${review.id}`, at: review.submitted_at, review })),
      ...conversation.threads.map((thread): Entry => ({ kind: "thread", key: `t${thread.id}`, at: thread.comments[0]?.created_at ?? "", thread })),
    ];
    // Parsed: servers may answer in different time zones around a DST change.
    return all.sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0));
  });

  const REVIEW: Record<PrReview["state"], MessageKey> = {
    approved: "prs.didApprove",
    changes_requested: "prs.didRequestChanges",
    commented: "prs.didReview",
    dismissed: "prs.reviewDismissed",
  };
</script>

<div class="conversation">
  {#if conversation.truncated}<div class="notice">{$t("prs.conversationTruncated")}</div>{/if}
  {#each entries as e (e.key)}
    {#if e.kind === "thread"}
      <PrThreadView
        thread={e.thread}
        memo="{memo}|thread|{e.thread.id}"
        location
        onopen={e.thread.outdated || !e.thread.path ? undefined : () => onopen(e.thread)}
        onreply={(text) => onreply(e.thread, text)}
        onresolve={(resolved) => onresolve(e.thread, resolved)}
      />
    {:else}
      {@const body = e.kind === "comment" ? e.comment.body : e.review.body}
      <div class="entry {e.kind === 'review' ? e.review.state : ''}">
        <div class="by">
          {#if e.kind === "comment"}<strong>{e.comment.author}</strong>{:else}{#each segments($t(REVIEW[e.review.state], markers("author"))) as seg}{#if seg.param}<strong>{e.review.author}</strong>{:else}{seg.text}{/if}{/each}{/if}
          <span title={e.at}>· {relativeTime(e.at)}</span>
        </div>
        {#if body.trim()}<Markdown source={body} />{/if}
      </div>
    {/if}
  {/each}
  <CommentBox memo="{memo}|comment" placeholder={$t("prs.commentPlaceholder")} submitLabel={$t("prs.comment")} onsubmit={oncomment} />
</div>

<style>
  .conversation {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 14px;
    padding-top: 14px;
    border-top: 1px solid var(--color-border);
  }

  .entry {
    padding: 8px 10px;
    border: 1px solid var(--color-border);
    border-radius: 6px;
  }

  .entry.approved {
    border-left: 3px solid var(--color-diff-add-text);
  }

  .entry.changes_requested {
    border-left: 3px solid var(--color-diff-del-text);
  }

  .by {
    color: var(--color-text-muted);
    font-size: 11px;
  }

  .by strong {
    color: var(--color-text-primary);
  }

  .by + :global(.markdown) {
    margin-top: 4px;
  }

  .notice {
    color: var(--color-text-muted);
    font-size: 11px;
  }
</style>
