<script lang="ts">
  import { globalSettings, updateGlobalSettings } from "../../lib/stores/settings";
  import { diffViewMode } from "../../lib/stores/ui";
  import { t } from "../../lib/i18n";

  const s = $derived($globalSettings);

  // Changing the default also switches the current view. (Done in the click
  // handler rather than an $effect, which re-ran on *any* settings change and
  // on mount, clobbering a view mode the user had toggled in the diff panel.)
  function setDiffView(mode: "unified" | "split") {
    updateGlobalSettings({ diff_view_mode: mode });
    $diffViewMode = mode;
  }

  function commitContextLines(input: HTMLInputElement) {
    const n = Math.round(Number(input.value));
    if (input.value.trim() === "" || !Number.isFinite(n)) {
      input.value = String(s.context_lines);
      return;
    }
    const clamped = Math.min(20, Math.max(0, n));
    input.value = String(clamped);
    updateGlobalSettings({ context_lines: clamped });
  }
</script>

<div class="section">
  <h1 class="section-heading">{$t("settings.nav.editor")}</h1>

  <div class="setting-group">
    <div class="setting-row">
      <div class="setting-label">
        <span class="label-text">{$t("settings.editor.diffView")}</span>
        <span class="label-hint">{$t("settings.editor.diffViewHint")}</span>
      </div>
      <div class="setting-control">
        <div class="segmented-control" role="group" aria-label={$t("settings.editor.diffView")}>
          <button
            class="segment"
            class:active={s.diff_view_mode === "unified"}
            aria-pressed={s.diff_view_mode === "unified"}
            onclick={() => setDiffView("unified")}
          >
            {$t("settings.editor.unified")}
          </button>
          <button
            class="segment"
            class:active={s.diff_view_mode === "split"}
            aria-pressed={s.diff_view_mode === "split"}
            onclick={() => setDiffView("split")}
          >
            {$t("settings.editor.split")}
          </button>
        </div>
      </div>
    </div>

    <div class="setting-row">
      <div class="setting-label">
        <span class="label-text">{$t("settings.editor.tabSize")}</span>
        <span class="label-hint">{$t("settings.editor.tabSizeHint")}</span>
      </div>
      <div class="setting-control">
        <select
          value={s.tab_size}
          aria-label={$t("settings.editor.tabSize")}
          onchange={(e) => updateGlobalSettings({ tab_size: Number(e.currentTarget.value) })}
        >
          <option value={2}>{$t("settings.editor.spaces", { count: 2 })}</option>
          <option value={4}>{$t("settings.editor.spaces", { count: 4 })}</option>
          <option value={8}>{$t("settings.editor.spaces", { count: 8 })}</option>
        </select>
      </div>
    </div>

    <div class="setting-row">
      <div class="setting-label">
        <span class="label-text">{$t("settings.editor.contextLines")}</span>
        <span class="label-hint">{$t("settings.editor.contextLinesHint")}</span>
      </div>
      <div class="setting-control">
        <input
          type="number"
          min="0"
          max="20"
          step="1"
          value={s.context_lines}
          aria-label={$t("settings.editor.contextLines")}
          onchange={(e) => commitContextLines(e.currentTarget)}
        />
      </div>
    </div>

    <div class="setting-row">
      <div class="setting-label">
        <span class="label-text">{$t("settings.editor.whitespace")}</span>
        <span class="label-hint">{$t("settings.editor.whitespaceHint")}</span>
      </div>
      <div class="setting-control">
        <label class="toggle">
          <input
            type="checkbox"
            aria-label={$t("settings.editor.whitespace")}
            checked={s.show_whitespace_changes}
            onchange={() => updateGlobalSettings({ show_whitespace_changes: !s.show_whitespace_changes })}
          />
          <span class="toggle-slider"></span>
        </label>
      </div>
    </div>

    <div class="setting-row">
      <div class="setting-label">
        <span class="label-text">{$t("settings.editor.wordWrap")}</span>
        <span class="label-hint">{$t("settings.editor.wordWrapHint")}</span>
      </div>
      <div class="setting-control">
        <label class="toggle">
          <input
            type="checkbox"
            aria-label={$t("settings.editor.wordWrap")}
            checked={s.word_wrap_in_diffs}
            onchange={() => updateGlobalSettings({ word_wrap_in_diffs: !s.word_wrap_in_diffs })}
          />
          <span class="toggle-slider"></span>
        </label>
      </div>
    </div>

    <div class="setting-row">
      <div class="setting-label">
        <span class="label-text">{$t("settings.editor.syntax")}</span>
        <span class="label-hint">{$t("settings.editor.syntaxHint")}</span>
      </div>
      <div class="setting-control">
        <label class="toggle">
          <input
            type="checkbox"
            aria-label={$t("settings.editor.syntax")}
            checked={s.syntax_highlighting}
            onchange={() => updateGlobalSettings({ syntax_highlighting: !s.syntax_highlighting })}
          />
          <span class="toggle-slider"></span>
        </label>
      </div>
    </div>

    <div class="setting-row">
      <div class="setting-label">
        <span class="label-text">{$t("settings.editor.diffTool")}</span>
        <span class="label-hint">{$t("settings.editor.diffToolHint")}</span>
      </div>
      <div class="setting-control">
        <input
          type="text"
          class="text-input"
          placeholder={$t("settings.notSet")}
          value={s.external_diff_tool ?? ""}
          aria-label={$t("settings.editor.diffTool")}
          onchange={(e) => updateGlobalSettings({ external_diff_tool: e.currentTarget.value.trim() || null })}
        />
      </div>
    </div>

    <div class="setting-row">
      <div class="setting-label">
        <span class="label-text">{$t("settings.editor.mergeTool")}</span>
        <span class="label-hint">{$t("settings.editor.mergeToolHint")}</span>
      </div>
      <div class="setting-control">
        <input
          type="text"
          class="text-input"
          placeholder={$t("settings.notSet")}
          value={s.external_merge_tool ?? ""}
          aria-label={$t("settings.editor.mergeTool")}
          onchange={(e) => updateGlobalSettings({ external_merge_tool: e.currentTarget.value.trim() || null })}
        />
      </div>
    </div>

    <div class="setting-row">
      <div class="setting-label">
        <span class="label-text">{$t("settings.editor.terminal")}</span>
        <span class="label-hint">{$t("settings.editor.terminalHint", { path: "{path}" })}</span>
      </div>
      <div class="setting-control">
        <input
          type="text"
          class="text-input"
          placeholder={$t("settings.editor.terminalPlaceholder")}
          aria-label={$t("settings.editor.terminalAria")}
          value={s.terminal_command ?? ""}
          onchange={(e) => updateGlobalSettings({ terminal_command: e.currentTarget.value.trim() || null })}
        />
      </div>
    </div>

    <div class="setting-row">
      <div class="setting-label">
        <span class="label-text">{$t("settings.editor.editor")}</span>
        <span class="label-hint">{$t("settings.editor.editorHint", { path: "{path}" })}</span>
      </div>
      <div class="setting-control">
        <input
          type="text"
          class="text-input"
          placeholder={$t("settings.editor.editorPlaceholder")}
          aria-label={$t("settings.editor.editorAria")}
          value={s.editor_command ?? ""}
          onchange={(e) => updateGlobalSettings({ editor_command: e.currentTarget.value.trim() || null })}
        />
      </div>
    </div>
  </div>
</div>

<style>
  .section {
    max-width: 640px;
  }

  .section-heading {
    font-size: 20px;
    font-weight: 600;
    color: var(--color-text-primary);
    margin: 0 0 24px;
  }

  .setting-group {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .setting-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 24px;
    padding: 12px 0;
    border-bottom: 1px solid var(--color-border);
  }

  .setting-row:last-child {
    border-bottom: none;
  }

  .setting-label {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
  }

  .label-text {
    font-size: 13px;
    font-weight: 500;
    color: var(--color-text-primary);
  }

  .label-hint {
    font-size: 11px;
    color: var(--color-text-muted);
  }

  .setting-control {
    flex-shrink: 0;
  }

  .segmented-control {
    display: flex;
    border: 1px solid var(--color-border);
    border-radius: 4px;
    overflow: hidden;
  }

  .segment {
    padding: 6px 14px;
    border: none;
    background: var(--color-surface);
    color: var(--color-text-muted);
    font-size: 12px;
    cursor: pointer;
    transition: background 0.1s, color 0.1s;
  }

  .segment:first-child {
    border-right: 1px solid var(--color-border);
  }

  .segment.active {
    background: var(--color-surface-elevated);
    color: var(--ink-accent);
  }

  .segment:hover:not(.active) {
    background: var(--color-surface-elevated);
    color: var(--color-text-primary);
  }

  input[type="number"],
  .text-input {
    padding: 6px 10px;
    border: 1px solid var(--color-border);
    border-radius: 4px;
    background: var(--color-surface);
    color: var(--color-text-primary);
    font-size: 12px;
    font-family: inherit;
  }

  input[type="number"]:hover,
  .text-input:hover {
    border-color: var(--color-text-muted);
  }

  input[type="number"]:focus,
  .text-input:focus {
    border-color: var(--ink-accent);
  }

  input[type="number"] {
    width: 60px;
  }

  .text-input {
    width: 180px;
    font-family: var(--font-mono);
  }

  .text-input::placeholder {
    color: var(--color-text-muted);
    font-family: var(--font-sans);
  }

  /* Toggle switch */
  .toggle {
    position: relative;
    display: inline-block;
    width: 36px;
    height: 20px;
    cursor: pointer;
  }

  .toggle input {
    opacity: 0;
    width: 0;
    height: 0;
    position: absolute;
  }

  .toggle-slider {
    position: absolute;
    inset: 0;
    background: var(--color-border);
    border-radius: 10px;
    transition: background 0.15s;
  }

  .toggle-slider::before {
    content: "";
    position: absolute;
    width: 16px;
    height: 16px;
    left: 2px;
    bottom: 2px;
    background: var(--color-text-muted);
    border-radius: 50%;
    transition: transform 0.15s, background 0.15s;
  }

  .toggle input:checked + .toggle-slider {
    background: var(--color-accent);
  }

  .toggle input:checked + .toggle-slider::before {
    transform: translateX(16px);
    background: var(--color-text-primary);
  }
</style>
