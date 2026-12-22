<script lang="ts">
  import { Loader2, MessageSquare } from "lucide-svelte";
  import type { ReviewDraft } from "../../lib/stores/prReview";
  import type { ReviewEvent } from "../../lib/types/hosting";
  import { t, type MessageKey } from "../../lib/i18n";

  interface Props {
    draft: ReviewDraft;
    /** Only commenting is possible: own or closed PR. */
    commentOnly: boolean;
    /** An unsubmitted review on the website is in the way. */
    blocked: boolean;
    onbody: (body: string) => void;
    onsubmit: (event: ReviewEvent) => Promise<boolean>;
  }

  let { draft, commentOnly, blocked, onbody, onsubmit }: Props = $props();

  let open = $state(false);
  let busy = $state(false);
  let chosen = $state<ReviewEvent>("comment");
  const event = $derived(commentOnly ? "comment" : chosen);

  const missing = $derived.by((): MessageKey | null => {
    if (draft.body.trim()) return null;
    if (event === "request_changes") return "prs.reviewNeedsSummary";
    return event === "comment" && !draft.comments.length ? "prs.reviewIsEmpty" : null;
  });

  const EVENTS: { id: ReviewEvent; text: MessageKey }[] = [
    { id: "comment", text: "prs.eventComment" },
    { id: "approve", text: "prs.eventApprove" },
    { id: "request_changes", text: "prs.eventRequestChanges" },
  ];

  async function submit() {
    if (busy || missing || blocked) return;
    busy = true;
    try {
      if (await onsubmit(event)) {
        open = false;
        chosen = "comment";
      }
    } finally {
      busy = false;
    }
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.stopPropagation();
      submit();
    } else if (e.key === "Escape") {
      e.stopPropagation();
      open = false;
    }
  }
</script>

<div class="review-bar">
  {#if open}
    {#if blocked}<div class="notice">{$t("prs.pendingReviewElsewhere")}</div>{/if}
    <textarea
      rows="3"
      value={draft.body}
      oninput={(e) => onbody(e.currentTarget.value)}
      onkeydown={handleKeydown}
      placeholder={$t("prs.reviewSummary")}
      aria-label={$t("prs.reviewSummary")}
      disabled={busy}
    ></textarea>
  {/if}
  <div class="row">
    <span class="pending">
      {#if draft.comments.length}<MessageSquare size={13} /> {$t("prs.pendingComments", { count: draft.comments.length })}{/if}
    </span>
    {#if open}
      <div class="events" role="radiogroup" aria-label={$t("prs.review")}>
        {#each EVENTS as ev (ev.id)}
          {@const off = commentOnly && ev.id !== "comment"}
          <label class:off title={off ? $t("prs.commentOnly") : undefined}>
            <input type="radio" name="review-event" value={ev.id} checked={event === ev.id} disabled={off || busy} onchange={() => (chosen = ev.id)} />
            {$t(ev.text)}
          </label>
        {/each}
      </div>
      <button class="btn" onclick={() => (open = false)} disabled={busy}>{$t("common.close")}</button>
      <button class="btn primary" onclick={submit} disabled={busy || blocked || !!missing} title={missing ? $t(missing) : undefined}>
        {#if busy}<Loader2 size={13} class="spinner" />{/if}
        {$t("prs.submitReview")}
      </button>
    {:else}
      <button class="btn" class:primary={draft.comments.length > 0} onclick={() => (open = true)}>{$t("prs.finishReview")}</button>
    {/if}
  </div>
</div>

<style>
  .review-bar {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px 0;
    border-top: 1px solid var(--color-border);
    font-size: 12px;
  }

  .row,
  .events,
  .pending,
  label {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .row {
    flex-wrap: wrap;
  }

  .pending {
    flex: 1;
    color: var(--color-text-muted);
    white-space: nowrap;
  }

  .events {
    gap: 12px;
    margin-right: 6px;
  }

  label {
    cursor: pointer;
  }

  label.off {
    opacity: 0.5;
    cursor: default;
  }

  textarea {
    width: 100%;
    box-sizing: border-box;
    padding: 6px 8px;
    border: 1px solid var(--color-border);
    border-radius: 4px;
    background: var(--color-bg);
    color: var(--color-text-primary);
    font: inherit;
    line-height: 1.5;
    resize: vertical;
  }

  textarea:focus {
    outline: none;
    border-color: var(--color-accent);
  }

  .notice {
    padding: 6px 10px;
    border: 1px solid var(--color-lane-2);
    border-radius: 4px;
  }

  .btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    border: 1px solid var(--color-border);
    border-radius: 4px;
    background: var(--color-surface-elevated);
    color: var(--color-text-primary);
    font-size: 12px;
    cursor: pointer;
  }

  .btn:hover:not(:disabled) {
    border-color: var(--color-accent);
  }

  .btn.primary {
    border-color: var(--color-accent);
    background: var(--color-accent);
    color: var(--color-bg);
  }

  .btn:disabled {
    opacity: 0.5;
    cursor: default;
  }
</style>
