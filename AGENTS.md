# Agents Guide for Twig

This file provides context for AI coding agents working on this codebase.

## What is Twig?

A lightweight Git GUI desktop app built with Tauri v2 (Rust backend + Svelte 5 frontend). Tagline: "Lighter than the rest." Primary target: Linux Wayland.

## Quick Orientation

- **Rust backend**: `src-tauri/src/` -- all git operations, app state, Tauri command handlers
- **Svelte frontend**: `src/` -- UI components, stores, typed IPC wrappers
- **No direct git logic in the frontend.** Everything goes through Tauri commands.

## Architecture Rules

1. **All git operations happen in Rust**, never in the frontend
2. **Read operations** use `git2` crate (`src-tauri/src/git/reader.rs`)
3. **Write operations** use system `git` CLI via `tokio::process` (`src-tauri/src/git/writer.rs`)
4. **No `unwrap()` in Rust** -- use `TwigError` and return `Result` from all commands
5. **All Tauri commands must be `async`**
6. **TypeScript types** must mirror Rust structs exactly (see `src/lib/types/git/<area>.ts`)
7. **Every Tauri command** gets a typed wrapper in `src/lib/api/<area>.ts` (re-exported by `src/lib/tauri.ts`) -- no direct `invoke()` elsewhere

## Key Files to Understand First

| File | Purpose |
|------|---------|
| `src-tauri/src/lib.rs` | Tauri builder -- all commands registered here |
| `src-tauri/src/state.rs` | `AppState` with `Mutex<HashMap<String, OpenRepo>>` |
| `src-tauri/src/error.rs` | `TwigError` enum -- add new variants here |
| `src-tauri/src/git/reader.rs` | git2-based reads: branches, diffs, status (graph IPC structs) |
| `src-tauri/src/commands/cli.rs` | `twig [path…]`: startup paths (`take_startup_paths`) and forwarding from later launches via `tauri-plugin-single-instance` → `open-paths` event (frontend: `openPathsAsTabs` in `appActions.ts`) |
| `src-tauri/src/commands/signing.rs` | Commit signing setup: `list_signing_keys` (GPG secret keys / SSH pub files + agent keys), `test_signing`, and `commit_result` (adds an actionable hint when a commit fails to sign) |
| `src-tauri/src/commands/launch.rs` | "Open in terminal / editor": `terminal_command` / `editor_command` settings (or platform defaults), split by `split_command` and spawned without a shell; `find_program` does PATH lookup |
| `src-tauri/src/git/create.rs` | `git init` (folder created if missing) and `git clone` from any URL with streamed progress; commands `init_repository` / `clone_repository` in `commands/repo.rs` (`register_repo` opens the result as a tab) |
| `src/components/layout/NewRepoDialog.svelte` | Clone-from-URL / initialize dialogs, opened via the `newRepoDialog` store (`src/lib/newRepo.ts`) |
| `src-tauri/src/git/graph.rs` | Commit graph: paginated walk + lane assignment (`LaneState`), full-history search, locate ref/commit row. The topological order is cached per (repo, tips signature) with lane checkpoints every 2000 rows and an oid→row index, so pages, search and locate don't re-walk history; any ref change rebuilds it. Timings: `src-tauri/src/git/bench.rs` (`TWIG_BENCH_REPO=… cargo test --release bench_large_repo -- --ignored --nocapture`) |
| `src-tauri/src/git/writer.rs` | CLI-based writes: checkout, commit, push, pull, stage |
| `src-tauri/src/commands/settings.rs` | `AppSettings` struct, load/save to `settings.json` |
| `src-tauri/src/commands/git_config.rs` | Read/write global `~/.gitconfig` values, detect LFS |
| `src/lib/types/git.ts` | Re-exports the shared IPC types from `src/lib/types/git/<area>.ts` (common, repo, graph, branches, diff, stash, settings, history, workspace); import from `types/git` |
| `src/lib/tauri.ts` | Re-exports the typed `invoke()` wrappers from `src/lib/api/<area>.ts` (repo, graph, branches, diff, stash, settings, github, history, workspace, hosting); import as `import * as tauri from "…/lib/tauri"` |
| `src/lib/repoSettings.ts` | Per-repository settings overrides: overridable keys, merge (`effectiveSettings`) and write routing; stores `globalSettings` / `repoOverrides` / derived `settings` in `stores/settings.ts`, saved to `repo_settings.json` |
| `src/lib/repoGroups.ts` | Repository groups: pure list ops; stored as `groups` in `repo_history.json` (store actions in `stores/repoHistory.ts`, open-all in `groupActions.ts`, "Add to group" menu in `groupMenu.ts`, Home `GroupsSection.svelte`, + menu entries via `repoMenu.ts`) |
| `src/lib/dashboard.ts` | Repository dashboard (group or all repos): scope, bounded-concurrency pool; panel `components/dashboard/Dashboard.svelte` (lazy); backend `git/dashboard.rs` (status of any validated working tree, fetch, `pull --ff-only`) |
| `src/lib/notify.ts` | New-upstream-commit detection (behind deltas around an auto-fetch) and system notifications via `tauri-plugin-notification` (toast when focused); setting `notify_new_commits` ; `announce()` shared by `src/lib/ciWatch.ts` (CI finished on open repos' HEAD, setting `notify_ci`) |
| `src/lib/windows.ts` | Multiple windows: per-window sessions (backend `commands/session.rs`, keyed by window label), new/restore/close handling; repos are refcounted per window in `state.rs`; settings/history/overrides synced across windows via `api/sync.ts` |
| `src/lib/themes.ts` | Custom colour themes: token list (test-synced with app.css), validation, contrast, import/export; editor `settings/CustomThemes.svelte`; applied in `stores/settings.ts` |
| `src/lib/i18n/` | Translations. `catalog/<area>.ts` each export `en` (source, keys `area.name`, `{param}` placeholders, plurals as `Intl.PluralRules` category objects) and `pl` with the same keys/placeholders (tested); merged in `en.ts`/`pl.ts`. Components use `$t("key", params)`, plain TS `tr()`, `splitMessage()` to wrap a placeholder in markup. Locale follows the `language` setting ("system" → navigator languages). `hardcoded.test.ts` fails CI on user-visible text in components that bypasses the catalog (`i18n-ignore` on a line only for non-language text) |
| `packaging/flatpak/` | Flatpak manifest (GNOME 51 runtime; repackages the release .deb + git from source), desktop file, AppStream metainfo (each release needs a `<release>` entry), build/Flathub notes; `flatpak.yml` builds and starts it, called by `packaging.yml` and `release.yml` |
| `site/` | Landing page for GitHub Pages (static HTML, no external requests). `pages.yml` publishes it with `docs/screenshots/` on push to `main`; describe released features only. `site/social-preview.png` is rendered from `docs/social-preview.html` |
| `src/lib/stores/graph.ts` | Central Svelte store for graph, branches, diffs, staging; graph pagination (`loadMoreCommits`, `ensureGraphLoaded`) |
| `src/lib/stores/graphSearch.ts` | Commit search state (highlight/filter modes, matches with graph row indices) |
| `src/lib/graphSelection.ts` | Graph multi-selection (Ctrl/Shift-click ranges) and the two-commit compare pair; stores `commitSelection` / `selectedCommits` in `graph.ts` |
| `src-tauri/src/git/squash.rs` | Squash a contiguous run of selected commits (validation + plan, run through the interactive rebase backend); UI in `graph/SquashDialog.svelte` |
| `src-tauri/src/git/patches.rs` | Save commits / working changes as patch files (format-patch via `-o`, byte-exact) and apply them (`git am --3way` / `git apply` with a 3-way fallback); UI in `src/lib/patchActions.ts` |
| `src-tauri/src/git/bisect.rs` | `git bisect` start/mark/reset and progress (marks, candidates left, first bad commit; custom terms); UI in the operation banner, commit menu and `src/lib/bisectActions.ts` |
| `src-tauri/src/git/grep.rs` | Code search: streamed, bounded `git grep` over the working tree or a commit; UI in `components/search/CodeSearch.svelte` (+ `src/lib/codeSearch.ts`) |
| `src-tauri/src/git/pickaxe.rs` | History search for code changes (`git log -S` / `-G`) over the graph tips, mapped to graph rows (`graph::matches_in_graph`); the graph search "Code" mode |
| `src-tauri/src/git/lfs.rs` | Git LFS via the git-lfs CLI: tracked patterns (`track --json`), locks (`locks --verify --json`), fetch / prune; UI `components/lfs/` (panel lazy-loaded from AppShell), store `stores/lfs.ts` |
| `src/lib/stores/clock.ts` | Shared minute clock (`now`) for relative dates |
| `src/lib/stores/settings.ts` | Settings store with auto-persist and CSS variable application |
| `src/lib/keybindings.ts` | Global keybinding registry, shortcut parsing, action dispatch |
| `src-tauri/src/commands/stash.rs` | Stash operations: list, push, pop, apply, drop |
| `src/components/staging/StashPanel.svelte` | Stash management UI (collapsible panel in staging area) |
| `src-tauri/src/credentials.rs` | Tokens in the OS keyring (Secret Service / Keychain / Credential Manager), cached in memory per session so polling never re-prompts the keyring; write only through the `set_*` functions so the cache stays in step |
| `src-tauri/src/github.rs` | GitHub REST API client (types, HTTP calls, URL parsing) |
| `src-tauri/src/commands/github.rs` | GitHub Tauri commands (validate, list, clone, create repo/PR) |
| `src/lib/types/github.ts` | GitHub TypeScript interfaces |
| `src/components/shared/Modal.svelte` | Reusable modal dialog component |
| `src/components/github/CloneFromGitHub.svelte` | Clone from GitHub interactive repo list |
| `src/components/github/CreateRepoOnGitHub.svelte` | Create new GitHub repository dialog |
| `src/components/github/CreatePullRequest.svelte` | Create pull request dialog |
| `src/components/settings/GitHubSettings.svelte` | GitHub PAT configuration in settings |
| `src-tauri/src/hosting/` | Hosting integrations: `config` (GitHub/GHE/GitLab/Gitea endpoints from settings), `remote` (provider-aware remote URL parsing), `net_auth` (keyring token for HTTPS fetch/pull/push), `github_api`/`gitlab`/`gitea` (PRs, CI, device flow), `patch` (unified diff → hunks), `review` (provider-neutral conversation/review types) with `review_github`/`review_gitlab`/`review_gitea`. Test clients against `test_server::serve` (local HTTP server that records requests) |
| `src-tauri/src/commands/hosting.rs` | Provider-agnostic `hosting_*` commands (PR list/detail/files/checkout/create, CI status, GitLab/Gitea tokens) + GitHub device flow; reviews are in `commands/reviews.rs` |
| `src/components/github/PullRequestsPanel.svelte` | Pull/merge request browser (opened via `prPanelOpen` store / `open_pull_requests` action); `PullRequestView` holds the review state and actions, `PrConversation`/`PrThread`/`CommentBox`/`ReviewBar` display them |
| `src/lib/stores/prReview.ts` | Unsubmitted reviews per PR (localStorage), text of open comment boxes, placing threads and drafts on diff lines (`reanchor` after new commits). Line comments go out with the head sha of the diff they were written on |
| `src/components/github/CiBadge.svelte` | Drop-in CI badge: `<CiBadge sha={oid} />` (backed by `src/lib/stores/ci.ts` `ciStatusFor(sha)`) |
| `src/lib/markdown.ts` | Safe Markdown renderer (escapes all HTML) for PR descriptions |

## Adding a New Feature

### Adding a new Tauri command

1. If it's a read, add a function to `src-tauri/src/git/reader.rs`
2. If it's a write, add a function to `src-tauri/src/git/writer.rs`
3. Create the `#[tauri::command]` handler in the appropriate `src-tauri/src/commands/*.rs`
4. Register it in `src-tauri/src/lib.rs` `invoke_handler`
5. Add the TypeScript interface to the matching `src/lib/types/git/<area>.ts`
6. Add the typed wrapper to the matching `src/lib/api/<area>.ts` (new area: add a module and an `export *` line in `src/lib/tauri.ts`)
7. Use the wrapper from Svelte components -- never call `invoke()` directly

### Adding a new setting

1. Add the field to `AppSettings` in `src-tauri/src/commands/settings.rs` (with `#[serde(default)]`)
2. Update the `Default` impl
3. Add the field to `AppSettings` in `src/lib/types/git/settings.ts`
4. Update defaults in `src/lib/stores/settings.ts`
5. Add UI control in the appropriate `src/components/settings/*.svelte` section
6. If the setting needs a CSS variable, apply it in `applyVisualSettings()` in `settings.ts`

### Adding a new keybinding

1. Add the action to `ACTIONS` array in `src/lib/keybindings.ts` with `id`, `label`, `category`, `defaultShortcut`
2. Register a handler with `onAction(actionId, handler)` in the component where the action logic lives
3. Handlers registered in `AppShell.svelte` for global actions; component-specific actions register in their own `onMount`

### Backend → UI events

Long-running commands report progress with `app.emit("<event>", payload)` (`tauri::Emitter`), e.g. `clone-progress` from `clone_repository`. Payloads carry an `op_id` chosen by the caller so concurrent operations don't mix. Subscribe through a typed wrapper in `src/lib/api/` (like `onCloneProgress`), never `listen()` directly in components.

### Shared UI primitives

- **Context menus**: `src/components/shared/ContextMenu.svelte` -- pass `x`, `y` (from the `contextmenu` event), `items: MenuItem[]` (`label`, `action`, `shortcut`, `danger`, `disabled`, `separator`), `onclose`. Handles viewport clamping, Esc, arrow keys, click-outside. The browser's default menu is disabled globally in `main.ts`.
- **Notifications**: `toast(kind, message, opts)` / `toastError(title, err)` from `src/lib/stores/toasts.ts` (rendered by `Toaster.svelte` in `AppShell`). Prefer toasts over blocking `message()` dialogs for operation results; keep `ask()`/`Modal` for confirmations.
- **Confirmations** for destructive actions use `ask()` from `@tauri-apps/plugin-dialog` and respect `$settings.confirm_destructive_ops`.
- **Background tabs**: a `refresh*(path)` store function returns early (before bumping its generation counter) when `path` isn't the active repo, or it would cancel the visible repo's load. Actions that work on a repository take its `path` as a required first argument; a click handler reads `$activeRepoPath` once, before any `await`/dialog, and passes it on. `src/lib/guards/activeRepo.test.ts` fails CI when the active tab is read after an `await`, used as a fallback, or imported into a module not on its list; `// active-repo-ok: <why>` on the line above allows a deliberate read. Dialog stores hold `{ path, … }` so a dialog hides over other tabs and closes with its own (tests: `stores/refreshRaces.test.ts`).
- **IPC contract**: `src/lib/guards/ipc.test.ts` compares every `#[tauri::command]` with the `invoke()` calls (names, arguments, registration in `lib.rs`) and the fields of `Serialize` structs with the TypeScript interface of the same name. Give both sides the same type name so they are compared.
- **Undo of HEAD moves**: pass `CommitOpResult.new_head` back as `expected`; the backend refuses when HEAD or the branch has moved since.
- **Settings view**: open/leave it with `openSettings()`/`closeSettings()` (`stores/repos.ts`); there is no active repo while it is shown, "This repository" uses `settingsRepoPath`.
- **Child processes**: build every `git`/`gpg`/`ssh-keygen`/… command with `crate::process::command` (tokio) or `std_command` (std), never `Command::new` -- on Windows they set `CREATE_NO_WINDOW` so no console window flashes per call (#103). `process::tests::no_raw_command_spawns` fails CI otherwise; only `commands/launch.rs` (user's terminal/editor) is exempt. In an AppImage they also restore the host's `PATH`/`LD_LIBRARY_PATH`/… (`process::unbundled_env`), otherwise system git and hooks load the bundled libraries.
- **Keyboard and focus** (`src/lib/a11y/`): `use:roving={{ items }}` makes a list, tree, tab strip or radio group one Tab stop with arrow keys; it owns `tabindex`, so items get at most a constant `tabindex="-1"` in the markup. Rows that contain buttons are `role="tree"`/`treeitem`, rows without are `listbox`/`option` (an `option`, `tab` or `button` must not contain a button). `use:containFocus` for menus and popovers (`Modal` does it itself), `use:scrollable` for content that only scrolls sideways, `ResizeHandle.svelte` for splitters. A top-level area gets `data-panel` and a label, so F6 reaches it.
- **File status** is shown with `StatusBadge.svelte` (letter + full word for screen readers), never with colour alone.
- **Git CLI helpers** in `git/writer.rs` are `pub(crate)`: `run_git`, `run_git_paths` (literal pathspecs after `--`), `safe_ref` (reject leading `-`), `rev_exists`. Always pass `--` before paths and validate refs with `safe_ref`.

### Adding a new component

Components go in `src/components/<feature>/`. Use existing patterns:
- Props via `$props()` (Svelte 5 runes)
- Reactive state via `$state()` and `$derived()`
- Side effects via `$effect()`
- Stores from `src/lib/stores/`
- Tauri calls from `src/lib/tauri.ts`

## Build & Dev Commands

```sh
npm install              # Install frontend deps
npm run tauri dev        # Dev mode (HMR + Rust rebuild on change)
npm run tauri build      # Production build
npm run build            # Frontend only build
npm run check            # TypeScript + Svelte type checking
npm test                 # Frontend unit tests (Vitest, `src/**/*.test.ts`)
npm run tauri build -- --debug --no-bundle && xvfb-run -a -s "-screen 0 1440x900x24" npm run test:e2e
                         # E2E scenarios (e2e/scenarios; needs tauri-driver + WebKitWebDriver);
                         # add `-- conflicts sync` to run only some of them
```

Rust-only check:

```sh
cd src-tauri && cargo check
```

CI (`.github/workflows/ci.yml`) runs on every push to `main` and every pull request: `npm run check`,
`npm test`, `npm run build`, `cargo clippy --all-targets -- -D warnings` and `cargo test` on ubuntu-22.04. Keep
all of them green locally before pushing. Releases are built separately by `release.yml` on `v*` tags.

## Coding Conventions

### Rust

- Error type: `TwigError` (in `error.rs`), uses `thiserror`
- No `unwrap()`, no `expect()` in library code (main.rs `expect` on Tauri run is the one exception)
- Async all commands, even if the body is sync (Tauri requirement for `State<>` access)
- `serde::Serialize` on all types crossing the IPC boundary
- Command results that are write operations return `CommandResult { success, message }`
- Commit text from git2: use `git::graph::{commit_summary, commit_message, commit_author_name, decode_text}`, never `summary()`/`message()`/`name()` — those return `None` for non-UTF-8 (e.g. Latin-1) commits, which shows up as empty text

### Frontend

- E2E: `e2e/run.mjs` runs `e2e/scenarios/*.mjs` against the debug build through `tauri-driver` with a tiny W3C WebDriver client (`e2e/webdriver.mjs`, no WebdriverIO). `e2e/harness.mjs` gives each scenario its own app, throwaway XDG dirs, git config and repositories (opened via a pre-written `session.json`) and user-level actions (`app.click`, `app.menu`, `app.action` for the command palette, `app.tab`, `app.refocus`, `app.press` for real key presses). `app.accessible("<screen>")` runs axe-core in both themes: call it once on every new screen or dialog. Don't click with the interface zoomed: WebDriver ignores the zoom and hits the wrong place. A step also fails when the page logs an error. Hosting is faked with a local HTTP server set as the GitHub API URL (`scenarios/review.mjs`). Assert on the repository (`repo.log()`, `repo.status()`, file contents), not only on the UI. CI runs it in the `e2e` job (ubuntu-22.04, `webkit2gtk-driver`, Xvfb; failure screenshot + HTML are uploaded as artifacts). Select elements by existing `aria-label`s/classes; row actions only show on hover/selection, so click the row first.
- E2E on Arch: `webkit2gtk-4.1` ships no `WebKitWebDriver`, but the one from the `webkitgtk-6.0` package of the same version works. To run scenarios in parallel give each its own `TWIG_E2E_PORT` and display (`xvfb-run -n <number>`; `-a` races when started at once and looks like a page crash).
- Unit tests: Vitest in the `node` environment, next to the code (`foo.ts` → `foo.test.ts`). Test pure logic and stores; mock `../tauri` with `vi.mock` (see `stores/graph.test.ts`) and stub `window`/`document` where needed (see `keybindings.test.ts`). UI behaviour belongs in the e2e scenarios.

- Svelte 5 runes (`$state`, `$derived`, `$effect`, `$props`) -- no legacy `let` reactivity
- TailwindCSS v4 with custom `@theme` tokens in `app.css` -- use `var(--color-*)` for colors
- Dark and light theme: a colour is defined in `app.css` for both. `src/lib/contrast.test.ts` computes the WCAG contrast of the text/background pairs in use (4.5:1; graph lanes 3:1); add a pair there when a component introduces one
- Accent and lane colours are fills. As text, icon or focus colour use `var(--ink-accent)` / `var(--ink-lane-N)`, which are mixed with the text colour to stay readable with every accent
- `src/lib/guards/styles.test.ts` fails on `outline: none` without a `/* focus: <what shows it> */` comment, on fill colours used as text, and on accent buttons whose background a `.btn:hover` rule replaces
- Buttons are at least 24×24 px (base rule in `app.css`); icon buttons need `align-items`/`justify-content: center`
- Layout must hold at 200% zoom (640×400 CSS px): panels shrink or scroll, nothing is cut off
- No nested `<button>` elements (Svelte 5 enforces valid HTML)
- Font: system UI for interface, monospace for code/hashes/diffs

### Design System Colors

```
Background:        #1a1b26 (--color-bg)
Surface:           #1f2335 (--color-surface)
Surface elevated:  #24283b (--color-surface-elevated)
Border:            #292e42 (--color-border)
Accent:            #7aa2f7 (--color-accent)
Accent secondary:  #bb9af7 (--color-accent-secondary)
Text primary:      #c0caf5 (--color-text-primary)
Text muted:        #a0a7c7 (--color-text-muted)
Diff add:          #9ece6a
Diff delete:       #f7768e
Lane colors:       #7aa2f7, #9ece6a, #e0af68, #f7768e, #bb9af7, #2ac3de
```

## Platform Notes

### Linux Wayland + NVIDIA

`main.rs` detects NVIDIA GPUs at runtime via `/proc/driver/nvidia` and configures WebKitGTK accordingly. On NVIDIA, `WEBKIT_DISABLE_DMABUF_RENDERER=1` is set before GTK init. On all Wayland GPUs, `GDK_GL=gles` is set. This is intentional -- do not remove it.

### Auto-updater

`createUpdaterArtifacts` is on, so release builds emit `.sig` files and tauri-action publishes `latest.json` (`linux-x86_64-deb`, `linux-x86_64-rpm`, `darwin-*`, `windows-x86_64`). The `verify-updater-json` CI job fails the release if a platform is missing. `UpdateChecker.svelte` only checks when `updater_mode` (`commands/updater.rs`) isn't `none`. `install` means the running binary is owned by the package type it was bundled as -- the AUR `twig-bin` package reuses the `.deb` binary but must update through pacman, and dev builds have no bundle type. `notify` is the Flatpak bundle from the releases page: it can only link to the download. The release stays a draft until published manually; `releases/latest/download/latest.json` only resolves after that.

### LFS

LFS pointer files in diffs are detected by checking for `version https://git-lfs.github.com/spec/` in the diff content. They display as "LFS object -- [size]" instead of raw pointer text. All LFS operations go through the system git CLI.

## Settings Architecture

Settings are stored separately from session state:

- **Session** (`session.json`): ephemeral layout state -- open repos, active tab, panel sizes. Managed by `src/lib/stores/repos.ts`.
- **Settings** (`settings.json`): durable user preferences -- UI options, diff preferences, keybinding overrides. Managed by `src/lib/stores/settings.ts`.
- **Git config** (`~/.gitconfig`): identity, pull strategy, signing. Read/written via `git config --global` CLI commands in `src-tauri/src/commands/git_config.rs`.
- **Secrets** (OS keyring): the GitHub token lives in Secret Service / Keychain / Credential Manager via `src-tauri/src/credentials.rs` (`keyring-core` + one store crate per platform; the store is installed lazily and retried until it succeeds), never in `settings.json` and never sent to the webview (the UI only calls `github_set_token` / `github_has_token`). A plaintext `github_token` left in an old `settings.json` is migrated on `load_settings`. GitLab/Gitea tokens use keyring accounts `gitlab-token:<host>` / `gitea-token:<host>`. "Sign in with GitHub" (device flow) uses a public OAuth App client ID baked in at build time from the `TWIG_GITHUB_OAUTH_CLIENT_ID` env var (`hosting::github_api::github_oauth_client_id()`); release builds take it from the repository variable of the same name, and without it the sign-in button is hidden. Every command that talks to a remote (fetch, pull, push, ls-remote, submodule update, …) must wrap its git call in `with_network_auth(&app, &repo_path, ...)`; the token is passed as a host-scoped `http.https://<host>/.extraheader` through `GIT_CONFIG_*` env vars only. When the server refuses the token, `run_git` repeats the command once without it, so the user's own credential helper still gets a chance (and never sees Twig's token). GitHub tokens are stored per host (`credentials::github_account(host)`): changing the GitHub host never sends one host's token to another.

Both JSON files live in Tauri's `app_data_dir`. Settings auto-persist with a 300ms debounce on any change.

Visual settings (accent color, font sizes, theme) are applied as CSS custom properties on `document.documentElement` via `applyVisualSettings()` in the settings store subscription. Theme switching sets `data-theme="light"` or `data-theme="dark"` on the root element; light theme colors are defined in `app.css` under the `[data-theme="light"]` selector.

### Settings Screen Sections

| Section | Component | What it controls |
|---------|-----------|------------------|
| General | `GeneralSettings.svelte` | Default repo dir, auto-fetch interval, max commits, confirmations |
| Appearance | `AppearanceSettings.svelte` | Theme (dark/light), accent color, interface zoom (`src/lib/zoom.ts`), interface/diff font sizes |
| Editor & Diff | `EditorDiffSettings.svelte` | Diff view mode, tab size, context lines, whitespace, word wrap, external tools |
| Git Configuration | `GitConfigSettings.svelte` | user.name/email, pull strategy, fetch.prune, GPG signing, LFS status |
| Keybindings | `KeybindingsSettings.svelte` | View/rebind all keyboard shortcuts, reset to defaults |

## Keybinding System

Global keybindings are managed by `src/lib/keybindings.ts`:

- **Actions**: defined in `ACTIONS` array with id, label, category, default shortcut
- **Handlers**: registered with `onAction(id, fn)`, returning an unsubscribe function
- **Overrides**: stored in `AppSettings.keybinding_overrides` as `Record<actionId, shortcutString>`
- **Shortcuts**: strings like `"Ctrl+Enter"`, `"Ctrl+Shift+P"`. Modifiers: `Ctrl`, `Shift`, `Alt`
- **Input exception**: shortcuts are suppressed when focused on input/textarea/select, except `commit` which works in the commit message textarea

Global actions (open repo, close tab, tab switching, settings, sidebar toggle, fetch/pull/push) are registered in `AppShell.svelte`. Component-specific actions (commit) are registered in their own component's `onMount`.

## V2 TODO

- Authentication / credential manager (GitHub token is in the OS keyring and used for HTTPS fetch/pull/push to the GitHub host via `hosting::net_auth::with_network_auth`; other hosts still rely on the system git credential helper)
- ~~GitHub API integration~~ ✓ (clone from GitHub, create repo, create PR via PAT in Settings > GitHub)
- SSH key management (partly: Settings > Git Configuration lists `~/.ssh/*.pub` and agent keys for SSH commit signing via `commands/signing.rs`; no key generation)
- ~~Conflict resolution UI~~ ✓ (operation banner + conflict list + 3-way resolver in `src/components/conflicts/`, backend `git/conflicts.rs`)
- Blame view
- ~~Git identity profiles~~ (use local git config directly, no extra abstraction needed)
- ~~Light theme~~ ✓ (dark/light toggle in Appearance settings, `[data-theme="light"]` in `app.css`)
- ~~Stash management UI~~ ✓ (list/push/pop/apply/drop via `StashPanel.svelte`, includes untracked files)
- ~~Interactive rebase UI~~ ✓ (`src/components/rebase/`, backend `git/history.rs`; also rebase onto and force push with lease)
- File history view
- Submodule support
