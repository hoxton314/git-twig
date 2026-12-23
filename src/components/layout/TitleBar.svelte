<script lang="ts">
  import { getCurrentWindow } from "@tauri-apps/api/window";
  import { getVersion } from "@tauri-apps/api/app";
  import { Minus, Square, X } from "lucide-svelte";
  import { t } from "../../lib/i18n";

  const win = getCurrentWindow();
  let version = $state("");

  getVersion().then((v) => (version = v));

  function minimize() {
    win.minimize();
  }

  function toggleMaximize() {
    win.toggleMaximize();
  }

  function close() {
    win.close();
  }
</script>

<div class="title-bar" data-tauri-drag-region>
  <span class="title">Twig</span>{#if version}<span class="version">v{version}</span>{/if}
  <span class="spacer"></span>
  <button class="win-btn" onclick={minimize} title={$t("windows.minimize")} aria-label={$t("windows.minimize")}>
    <Minus size={14} />
  </button>
  <button class="win-btn" onclick={toggleMaximize} title={$t("windows.maximize")} aria-label={$t("windows.maximize")}>
    <Square size={11} />
  </button>
  <button class="win-btn win-close" onclick={close} title={$t("common.close")} aria-label={$t("common.close")}>
    <X size={14} />
  </button>
</div>

<style>
  .title-bar {
    display: flex;
    align-items: center;
    height: 32px;
    padding: 0 8px;
    background: var(--color-bg);
    border-bottom: 1px solid var(--color-border);
    flex-shrink: 0;
    user-select: none;
  }

  .title {
    font-size: 12px;
    font-weight: 600;
    color: var(--color-text-muted);
    padding-left: 4px;
  }

  .version {
    font-size: 12px;
    color: var(--color-text-muted);
    margin-left: 6px;
  }

  .spacer {
    flex: 1;
  }

  .win-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 100%;
    border: none;
    background: transparent;
    color: var(--color-text-muted);
    cursor: pointer;
    transition: background 0.1s, color 0.1s;
  }

  .win-btn:hover {
    background: var(--color-surface-elevated);
    color: var(--color-text-primary);
  }

  .win-close:hover {
    background: color-mix(in srgb, var(--color-diff-del-text) 30%, transparent);
    color: var(--color-diff-del-text);
  }
</style>
