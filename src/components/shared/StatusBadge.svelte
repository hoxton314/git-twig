<!-- Status of a file as a coloured letter (A, M, D…); screen readers get the full word. -->
<script lang="ts">
  import { FILE_STATUS_LABELS } from "../../lib/fileStatus";
  import { t } from "../../lib/i18n";

  interface Props {
    status: string;
    small?: boolean;
  }

  let { status, small = false }: Props = $props();

  const label = $derived(FILE_STATUS_LABELS[status] ? $t(FILE_STATUS_LABELS[status]) : status);
</script>

<span class="badge {status}" class:small title={label} aria-hidden="true">{status.charAt(0).toUpperCase()}</span><span class="sr-only">{label}</span>

<style>
  .badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    border-radius: 3px;
    font-family: var(--font-sans);
    font-size: 10px;
    font-weight: 700;
    flex-shrink: 0;
    background: color-mix(in srgb, var(--color-lane-2) 14%, transparent);
    color: var(--ink-lane-2);
  }

  .badge.small {
    width: 16px;
    height: 16px;
    font-size: 9px;
  }

  .badge.added,
  .badge.untracked {
    background: var(--color-diff-add-bg);
    color: var(--color-diff-add-text);
  }

  .badge.deleted,
  .badge.conflicted {
    background: var(--color-diff-del-bg);
    color: var(--color-diff-del-text);
  }

  .badge.renamed,
  .badge.copied {
    background: color-mix(in srgb, var(--color-accent) 14%, transparent);
    color: var(--ink-accent);
  }
</style>
