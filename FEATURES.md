# Twig: Complete Feature List

Every user-facing feature of Twig (as of v0.6.1), including the small ones. Grouped by area of the
app. Shortcuts listed are the defaults; every action can be rebound in **Settings → Keybindings**,
and every action is also in the command palette.

---

## 1. Repositories & workspace

### Opening and creating repositories
- Open a local repository with a folder picker (<kbd>Ctrl</kbd>+<kbd>O</kbd>); the picker starts in
  the configurable *default repository directory*.
- **Clone from any URL** (HTTPS or SSH) with streamed live progress, a chosen parent folder and an
  editable folder name.
- **Initialize a new repository** (`git init`): the folder is created if it doesn't exist, with a
  configurable initial branch name.
- **Clone from GitHub / GitLab / Gitea**: browse your account's repositories (filterable, with
  Private / Public / Fork badges and "updated N days ago"), pick a destination, optionally clone over
  SSH, load more pages.
- **Create a new GitHub repository** from the app (name, description, public/private, "Initialize
  with README"), then clone it locally or open it on GitHub.
- Newly cloned or initialized repositories open as a tab automatically.

### Command-line launcher
- `twig .` or `twig path/to/repo …` opens one or more repositories as tabs.
- Single-instance: launching `twig` again while it is running forwards the paths to the existing
  window instead of starting a second app.

### Tabs
- Many repositories open at once, each in its own tab.
- Next / previous tab (<kbd>Ctrl</kbd>+<kbd>Tab</kbd> / <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Tab</kbd>).
- Reorder tabs by dragging, with <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>←</kbd>/<kbd>→</kbd>, or with
  <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>PageUp</kbd>/<kbd>PageDown</kbd>.
- Close tab (<kbd>Ctrl</kbd>+<kbd>W</kbd>), close other tabs, close tabs to the right.
- Tab context menu: pin/unpin to favorites, add to group, open folder, copy path, move left/right.
- Tab tooltip shows the full repository path.
- Restore tabs on startup (optional).
- **Repository menu** in the tab bar: search repositories, sections for groups and favorites &
  recent, shows "open" / "missing" markers, plus Open local, Clone from URL, Clone from GitHub,
  New repository, New GitHub repo.

### Home screen
- Quick actions: Open Repository, Clone from URL, New Repository, Clone from GitHub, New GitHub Repo.
- Hint for the command palette shortcut.
- **Favorites** (pinned repositories) and **Recent** repositories, with sort by recent or by name.
- Missing-folder detection ("Missing" badge).
- Per-row actions: pin/unpin, add to group, remove from the recent list; "Clear" the recent list.
- List of currently open repositories.
- Go to home screen with <kbd>Ctrl</kbd>+<kbd>H</kbd>.

### Repository groups
- Create, rename and delete named groups of repositories.
- Add a repository to a group from a tab, the home screen or the repo menu; "New group with this
  repository".
- **Open all**: open every repository of a group as tabs at once.
- Shows the repo count, how many are open, and flags folders that no longer exist.
- Remove a repository from a group (the folder itself is untouched).

### Repository dashboard
- Status table for a group, or for **all known repositories**.
- Columns: repository, branch (with detached marker), sync state (ahead/behind, in sync, diverged,
  local only, no upstream), changes (clean / dirty), last fetched, status.
- **Fetch all**: `git fetch --all --prune` in every repo, 3 at a time.
- **Pull all**: fast-forward only (`git pull --ff-only`) for every repo that is behind; never merges;
  diverged repos are flagged for manual handling.
- Stop button (don't start the remaining repositories), refresh status, progress summary.

### Multiple windows
- New window (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>N</kbd>), each with its own saved set of tabs.
- Window sessions are restored on next launch.
- Settings, recent repositories and per-repo overrides stay in sync across all windows live.
- Custom title bar with minimize / maximize / close; automatically hidden on tiling window managers
  (Hyprland, Sway, i3, niri, river, bspwm, dwm, xmonad, qtile, awesome, herbstluftwm).

### Layout
- Sidebar (branches, tags, worktrees, submodules, LFS, pull requests), commit graph, staging panel
  and diff panel.
- Resizable panels (drag handles) with saved sizes; toggle sidebar (<kbd>Ctrl</kbd>+<kbd>B</kbd>).
- Refreshes the repository automatically when the window regains focus.

### Status bar
- Current branch or detached HEAD (with SHA), "(no commits)" for empty repos.
- Ahead / behind counts versus upstream, or "No upstream" with a hint to push.
- Indicator for an in-progress operation (merging, rebasing, interactive rebase, cherry-picking,
  reverting, bisecting, applying patches).
- Count of operations running in other tabs.
- "Last fetched N min ago".

### Open externally
- Open repository folder in the file manager.
- Open repository in terminal (configurable command, `{path}` placeholder; defaults to `$TERMINAL`
  or a detected terminal).
- Open repository in editor (configurable command; defaults to `code`, else the system opener).
- Copy repository path.

---

## 2. Command palette & keyboard

- **Command palette** (<kbd>Ctrl</kbd>+<kbd>K</kbd>): fuzzy search over every action, open tabs, local
  branches (checkout), remote branches, favorites, recent repositories.
- Shows each action's shortcut; arrow keys to navigate, Enter to run, Esc to close.
- ~90 bindable actions in categories: Navigation, Repository, Panels, Git, Commit, Staging, Graph,
  History, Application, Hosting, Diff.
- Shortcuts are suppressed while typing in inputs, except Commit inside the message box.
- <kbd>Shift</kbd>+<kbd>F10</kbd> opens the context menu for the selected item.
- All context menus support keyboard navigation (arrows, Esc) and stay inside the viewport.

### Default shortcuts
| Shortcut | Action |
| --- | --- |
| <kbd>Ctrl</kbd>+<kbd>K</kbd> | Command palette |
| <kbd>Ctrl</kbd>+<kbd>O</kbd> | Open repository |
| <kbd>Ctrl</kbd>+<kbd>W</kbd> | Close tab |
| <kbd>Ctrl</kbd>+<kbd>Tab</kbd> / <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Tab</kbd> | Next / previous tab |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>PageUp</kbd> / <kbd>PageDown</kbd> | Move tab left / right |
| <kbd>Ctrl</kbd>+<kbd>H</kbd> | Home screen |
| <kbd>Ctrl</kbd>+<kbd>,</kbd> | Settings |
| <kbd>Ctrl</kbd>+<kbd>B</kbd> | Toggle sidebar |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>N</kbd> | New window |
| <kbd>Ctrl</kbd>+<kbd>Enter</kbd> | Commit |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> | Push |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> | Pull |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> | Fetch all |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd> | Search code |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd> | Undo history (reflog) |
| <kbd>Shift</kbd>+<kbd>F10</kbd> | Commit context menu |
| <kbd>Alt</kbd>+<kbd>↓</kbd> / <kbd>Alt</kbd>+<kbd>↑</kbd> | Next / previous change in diff |
| <kbd>Ctrl</kbd>+<kbd>F</kbd> | Search the graph or the diff (whichever has focus) |

### Graph keyboard navigation
- <kbd>↑</kbd>/<kbd>↓</kbd> or <kbd>k</kbd>/<kbd>j</kbd>, <kbd>PageUp</kbd>/<kbd>PageDown</kbd>,
  <kbd>Home</kbd>/<kbd>End</kbd> to move the selection.
- <kbd>Shift</kbd>+arrows extends a multi-selection.
- <kbd>/</kbd> or <kbd>Ctrl</kbd>+<kbd>F</kbd> opens search; <kbd>F3</kbd> / <kbd>Shift</kbd>+<kbd>F3</kbd>
  step through matches; <kbd>Esc</kbd> clears the selection.

---

## 3. Commit graph

### Display
- Coloured lanes for branches and merges.
- Branch, remote-branch, tag and HEAD pills on commits.
- **Signature badges**: verified, good but untrusted key, expired signature, expired key, revoked
  key, unknown key, bad signature (with key ID in the tooltip).
- "Not pushed to remote" marker on local-only commits.
- CI status badges (via hosting integration).
- Bisect markers on commits (good / bad / skipped / testing / first bad).
- "Uncommitted changes" row at the top with staged / modified counts.
- Columns: Graph, Description, Author, SHA, Date. Show/hide columns, resize by dragging,
  double-click to reset, "Reset column widths".
- Date format: relative ("5m ago"), absolute ("2024-05-01 14:30"), or system locale.
- Row density: compact, normal, comfortable.
- Hide remote branches; show current branch only (per-repo overridable).

### Performance
- Paginated history (configurable commits per page); more loads as you scroll, or "Load all".
- Topological order cached per repository with lane checkpoints, so paging, search and jumping
  don't re-walk history; handles repositories with hundreds of thousands of commits.
- Correctly decodes non-UTF-8 (e.g. Latin-1) commit messages and author names.

### Navigation
- Jump to HEAD.
- **Go to branch, tag or commit**: popover with ref autocompletion (head / local / tag / remote) or
  any SHA / revision expression.
- Warns when a ref isn't visible with the current view options.

### Search
- **Commit search** over messages, authors, emails and SHAs across the full history.
- **Code (pickaxe) search**: find commits that add or remove a string (`git log -S`), or with
  regex mode, whose changed lines match (`git log -G`); match case; limit to paths.
- **Highlight mode** (jump between matches with Enter / Shift+Enter, "N of M") or **Filter mode**
  (show only matching commits).
- Match counts, truncation notice for very large result sets.

### Selection
- Click to select a commit and see its diff.
- **Multi-select** with <kbd>Ctrl</kbd>-click and <kbd>Shift</kbd>-click ranges.
- Select exactly two commits to **diff them against each other**.

### Commit context menu
- Checkout commit (detached HEAD, with confirmation).
- Create branch here… / Create tag here…
- Cherry-pick commit; revert commit.
- Rebase current branch onto this commit…; interactive rebase from here…
- Reset current branch here: soft, mixed or hard (hard reset stashes uncommitted changes first).
- Copy SHA, copy short SHA, copy message.
- Save as patch…
- Search code at this commit…
- Undo history…
- Bisect: start (this commit is bad / good), mark as good / bad, skip.
- **With multiple commits selected:** cherry-pick N commits onto the current branch (skips ones
  already on HEAD), squash N commits…, save N commits as one patch file or as separate patch files,
  start bisect with a bad/good pair, copy compared range (`older..newer`), copy N SHAs / short SHAs,
  select only one commit.
- Undo toasts after checkout / reset ("Back to …", "Restored … to …").

### Create branch from a commit
- Name validation (no spaces etc.), optional "Check out after creating".

### Squash
- Combine a contiguous run of selected commits into one, with an editable combined message.
- Newer commits on top are automatically rebased onto the result.
- Warns when the commits are already on remote branches (force push needed).
- Optional autostash of uncommitted changes; pauses on conflicts with banner to continue/abort.

---

## 4. Staging & working changes

### Changed files
- Separate **Unstaged** and **Staged** lists.
- **Tree view** (grouped by folder) or flat list; toggle per click, shortcut or setting.
- **Filter files by path**; bulk actions then act on the "N shown" files only.
- Stage all / unstage all / discard all (or only the filtered files).
- Stage, unstage or discard a whole folder.
- File status icons: added, modified, deleted, renamed, copied, typechange, untracked, conflicted.
- Confirmation before discarding or deleting untracked files (can be turned off).
- Confirmation when staging conflicted files (marks them resolved).

### File context menu
- Stage / unstage; discard changes…; delete untracked file…
- Resolve conflict… (for conflicted files)
- File history; Blame.
- Open in default app; open in editor; reveal in file manager.
- Open in external diff tool.
- Copy path; copy absolute path.
- **Add to `.gitignore`**: ignore this file name, ignore all `*.ext` files, or ignore this folder
  (with a warning if matching files are already tracked).

### Hunk & line staging
- Stage, unstage or discard a **single hunk**.
- Select individual lines (click, <kbd>Shift</kbd>+click for ranges, "select every changed line in
  this hunk") and stage, unstage or discard **just those lines**.
- Writes are queued so rapid clicks are applied in order.

### Commit box
- Commit message with summary-length indicator (keep under 50, max 72 characters).
- **Conventional commits** helper: type picker (feat, fix, docs, refactor, test, chore, perf, style,
  build, ci, revert) and optional scope.
- **Amend** last commit (warns if it was already pushed, button shows "Amend Last Commit").
- **Sign-off** (`Signed-off-by` trailer).
- **Co-authors**: picker with recent authors from history (with commit counts) or a custom
  `Name <email>`; adds `Co-authored-by` trailers.
- **Commit template**: insert the repository's `commit.template`.
- **Recent messages** history (<kbd>Ctrl</kbd>+<kbd>↑</kbd>/<kbd>↓</kbd> in the message box, or a
  dropdown).
- **Skip hooks** toggle (`--no-verify`).
- **Hook output** panel showing everything git and the hooks printed during the commit.
- Commit button shows the number of staged files.
- **Undo last commit** (keeps changes staged).
- Helpful hint when commit signing fails.

### Push / pull toolbar
- Pull and Push buttons with progress.
- More push options: **force push with lease** (with confirmation), create pull request.
- Push a branch with no upstream sets the upstream automatically.
- Pull handles stash conflicts with a dedicated message.

---

## 5. Diff viewer

- **Unified** or **split** (side-by-side) view, with a configurable default.
- **Syntax highlighting** for Bash, C, C++, C#, CSS, Dart, Dockerfile, Go, INI/TOML, Java,
  JavaScript, JSON, Kotlin, Less, Lua, Makefile, Markdown, Nix, PHP, Python, Ruby, Rust, SCSS, SQL,
  Swift, TypeScript, XML/HTML/Svelte/Vue, YAML (languages load lazily).
- **Word-level (inline) change highlighting** inside changed lines.
- **Find in diff** (<kbd>Ctrl</kbd>+<kbd>F</kbd>) with match count and Enter / Shift+Enter stepping.
- Previous / next change navigation (<kbd>Alt</kbd>+<kbd>↑</kbd>/<kbd>↓</kbd>).
- Hide / show whitespace-only changes (toggle + setting + shortcut).
- Configurable tab size, context lines and word wrap.
- **Expand hidden lines**: show N more lines above / below, show rest of file.
- "No newline at end of file" markers.
- Special cases: binary file, renamed without changes, new/deleted empty file, only whitespace
  changes (hidden), no content changes.
- **Git LFS pointers** shown as "LFS object — size" instead of pointer text.
- **Large diffs** are collapsed with "Show anyway"; huge diffs are virtualized and render only what
  is on screen.
- **Image diff** (PNG, JPEG, GIF, WebP, SVG, BMP, ICO, AVIF, TIFF): side by side, **swipe** slider,
  and **onion skin** modes; added/deleted file previews.
- **Audio preview** (MP3, WAV, OGG/OGA, Opus, FLAC, M4A, AAC, WebA) for previous and current versions.
- Header shows working vs staged changes, files changed, and compare mode for two commits.

---

## 6. Branches, tags & remotes

### Branch list (sidebar)
- Local and remote branches, grouped by remote.
- Filter branches; create new branch inline; fetch all; manage remotes.
- Tracking info, ahead/behind counts per branch, CI badge on branches.
- Detached-HEAD notice with a hint to create a branch.
- **Drag a branch onto another** to merge or rebase it.

### Branch context menu
- Checkout (remote branches: "Checkout as <name>" creates a tracking branch).
- Merge into current; merge "A" into "B" (checks out target first if needed).
- Rebase current onto this; rebase "A" onto "B".
- Pull (fast-forward).
- Push to upstream, or push to remote and set upstream.
- Set upstream… (pick from remote branches, filterable) / unset upstream.
- Create branch from here…; rename… (keeps upstream config).
- Compare with current / compare with another branch.
- Copy name.
- Delete… (with force-delete prompt when not fully merged, and **Undo** right after).
- Delete from remote…
- On a remote: fetch it, prune stale branches, copy URL, manage remotes.

### Compare branches
- Dialog listing commits only on each side, "same history" detection, click a commit to show it in
  the graph.

### Branch name validation
- Rejects existing names, spaces, leading `-`, and characters git disallows.

### Remotes
- Add, edit (name, fetch URL, separate push URL), remove remotes.
- Copy fetch / push URL; prune stale remote-tracking branches per remote.

### Tags
- Tag list with filter; lightweight vs annotated (shows tagger and date).
- Create tag at HEAD or any commit: lightweight or annotated with message, optionally push after
  creating.
- Show in graph; checkout tag (detached); push tag to remote; push all tags; copy tag name.
- Delete local tag (with **Undo**); delete tag from remote.

---

## 7. History rewriting & advanced operations

### Interactive rebase
- Choose a base (branch, tag, commit, `HEAD~5`, or "from root") and load the commits.
- Per commit: **pick, reword, edit, squash, fixup, drop**, via dropdown or one key per row
  (<kbd>p</kbd>, <kbd>r</kbd>, <kbd>e</kbd>, <kbd>s</kbd>, <kbd>f</kbd>, <kbd>d</kbd>).
- Reorder by dragging or <kbd>Alt</kbd>+<kbd>↑</kbd>/<kbd>↓</kbd>.
- Inline new messages for reword and combined messages for squash.
- Flags commits already in the base ("in base", set to drop) and merge commits that will be
  flattened.
- Validation (first kept commit can't be squash/fixup, reword needs a message).
- Autostash option.

### Rebase onto
- Rebase the current branch onto any branch or commit, with autostash and a warning when the
  branch tracks a remote (force push needed); shortcut to switch to interactive.

### Cherry-pick, revert, reset
- Cherry-pick one commit or a range of selected commits; revert a commit; soft / mixed / hard reset.
- Conflict handling continues through the rest of a cherry-pick range.

### Operation banner (merge / rebase / cherry-pick / revert / patch series / bisect)
- Shows what is in progress, step N of M, onto which branch.
- **Continue**, **Skip** current commit, **Abort** (each with shortcuts and confirmations).
- Continue dialog to review / edit the merge or rebased commit message (<kbd>Ctrl</kbd>+<kbd>Enter</kbd>).
- "Stopped to edit" notice for rebase edit stops; link to show the current commit in the graph.

### Conflict resolution
- Conflicted file list with conflict kind (both modified, both added, deleted by us/them, added by
  us/them, both deleted).
- Per file: take ours, take theirs (including delete variants), mark resolved, open in external
  merge tool, resolve in editor.
- Resolve **every file** with ours / theirs in one click.
- **Three-way resolver**: ours / base / theirs with a result pane; per conflict choose ours, theirs,
  both (ours first), both (theirs first) or base, with undo; jump between conflicts
  (<kbd>Alt</kbd>+<kbd>↑</kbd>/<kbd>↓</kbd>); unresolved counter.
- Edit the result as plain text.
- Handles symlinks, binary, non-UTF-8 and too-large files (choose a side or use the merge tool).
- Warns before marking a file that still contains conflict markers, and about unsaved changes.
- "Save & mark resolved".

### Bisect
- Start from the graph (selected commit is bad / good, or from a bad+good selection).
- Mark good / bad / skip from the banner, the commit menu or shortcuts.
- Progress: candidates left and estimated steps; shows the commit under test.
- Announces the first bad commit; supports custom bisect terms.
- Reset bisect (returns HEAD to where it started).

### Undo history (reflog)
- Every HEAD movement listed with time and message (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd>).
- **Restore** to any point (check out / reset branch / detached), optionally auto-stashing
  uncommitted changes first.
- Show entry in graph; marks the current entry and commits that no longer exist.

### Patches
- Save one commit, several commits as one file, or several commits as separate files
  (`format-patch`, byte-exact).
- Save working changes as a patch.
- Apply a patch file: mailbox series via `git am --3way`, plain diffs via `git apply`, with a
  three-way fallback offer when it doesn't apply cleanly; conflicts continue through the banner.

### Force push
- Force push with lease (`--force-with-lease`) with an explanatory confirmation.

---

## 8. Stashes

- Stash panel in the staging area: list with message, age and "+untracked" tag.
- Stash with optional message; options **Keep staged** and **Include untracked**.
- **Stash only selected files** (file picker with staged / partly staged / unstaged / untracked tags).
- Pop, apply (keep), drop (with confirmation).
- **Stash viewer**: inspect tracked changes and untracked files of a stash.
- Rename a stash.
- **Create branch from stash** (checks out a branch at the stash base, applies and drops it).

---

## 9. File history, blame & code search

### File history
- Pick any file (filterable file picker) or open from a file's context menu.
- Commits that changed the file, **following renames** ("renamed from …").
- Per-commit diff of that file; load more.
- Show in graph, blame at this commit, copy SHA.

### Blame
- Lines grouped by commit with an **age heat bar**.
- Click to select a block; jump to the next block from the same commit.
- **Blame previous revision** (re-blame at the commit's parent) with back navigation.
- Show commit in graph; open file history.
- Follows renames ("from path").

### Code search
- `git grep` over the **working tree** or **any commit** (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd>).
- Regex (POSIX extended), match case, whole words, limit to paths.
- Streamed, bounded results with match/file counts.
- Open a result in the editor, show blame at the line, show the diff for files with uncommitted
  changes.

---

## 10. Submodules, worktrees & Git LFS

### Submodules
- List with status: not initialized, commit differs, local changes, up to date; tooltips with URL,
  branch, recorded vs checked-out commit.
- Click to initialize, or open the submodule in a new tab.
- Update all (init, recursive), update one to its recorded commit, sync URLs from `.gitmodules`,
  copy URL.

### Worktrees
- List worktrees (main tag, detached SHA, missing-directory warning).
- **Add worktree**: new branch (from a start point) or an existing branch, location picker,
  optionally open in a new tab.
- Open in new tab, copy path, remove (warns about uncommitted changes), prune stale worktrees.

### Git LFS
- Detects whether git-lfs is installed (with install hint).
- **Tracked patterns**: list, add (optionally *lockable*), untrack; shows which file defines each
  pattern.
- **Locks**: list (yours vs others), lock a file, unlock, force-unlock someone else's lock, reload
  from server.
- **Objects**: fetch for the current checkout or all refs; **prune** unneeded local objects (shows
  count and size first).

---

## 11. Hosting: GitHub, GitLab, Gitea

### Accounts
- **Sign in with GitHub** via device flow (copy the code, open the URL, wait for authorization).
- Or a personal access token; GitLab and Gitea access tokens per instance.
- **GitHub Enterprise** host and API URL; self-hosted **GitLab** and **Gitea** instance URLs.
- Connection status ("Connected as @login").
- Tokens are stored in the OS keyring (Secret Service / Keychain / Credential Manager), never in a
  config file, never exported, never exposed to the UI.
- Optional: use the GitHub token for HTTPS fetch / pull / push, sent only to that host via
  environment-only git config (never written to disk).

### Pull / merge requests
- Pull requests panel (merge requests on GitLab), filter by Open / Closed / Merged / All, by remote,
  and by title, author, branch or number.
- List shows state, draft, review status (approved / changes requested / review required),
  comment count, CI badge.
- Detail view: author, head → base, opened/updated times, merge state, tabs for **Conversation**
  (description, comments, reviews and threads; safely rendered Markdown), **Files** (per-file diffs)
  and **Checks** (with links to details).
- **Checkout locally** as `pr/<number>`; open in browser; copy URL, branch name or reference.

### Reviewing
- Comment on a pull request; reply to, resolve and reopen threads, in the conversation or under the
  line of the diff they belong to. Outdated threads show the code they were written on.
- **Comment on any line** of the diff by clicking its number: right away, or collected in a review.
- **Submit a review**: comment, approve or request changes, with a summary and all line comments.
- An unsubmitted review is kept on this computer. After new commits its comments follow their
  lines; the ones whose line is gone can be moved to the summary.
- Works on GitHub, GitLab and Gitea/Forgejo, as far as their APIs go (Forgejo can't resolve threads).

### Create pull request
- Target repository, head repository (**including from forks** on GitHub), base branch, title and
  description.
- Warns if the branch isn't pushed or has unpushed commits, with a Push button.
- Link to the created PR.

### CI status
- CI badges (passed, failed, running, neutral/skipped, none) on branches, commits and PRs, with a
  list of individual checks.
- Refresh CI status action.

---

## 12. Notifications & background activity

- **Auto-fetch** open repositories at a configurable interval (per-repo overridable).
- **New upstream commits notification** after an auto-fetch, for the current branch or all branches
  with an upstream: a system notification when Twig is in the background, a toast otherwise.
- **CI finished notification** for the checked-out commit of open repositories (all results or
  failures only).
- Toast notifications for operation results, many with **Undo** buttons (branch / tag delete,
  checkout, reset).

---

## 13. Settings

Settings auto-save; most diff/graph options can be **overridden per repository**.

### General
- Language (System, English, Polish).
- Default repository directory.
- Auto-fetch interval.
- New-commit notifications (off / current branch / all branches); CI notifications (off / all /
  failures only).
- Commits per page.
- Confirm destructive operations.
- Restore tabs on startup.
- Show changed files as a tree.
- Settings folder location with "Open folder".
- **Import / export settings** to move preferences to another machine (tokens excluded).

### This repository (per-repo overrides)
- Override auto-fetch interval, commits per page, hide remote branches, current branch only, tab
  size, context lines, whitespace, word wrap, syntax highlighting, tree view, external diff tool,
  external merge tool.
- Each shows the global value; "Reset all overrides to global".

### Appearance
- Dark or light theme.
- Accent colour: blue, green, yellow, red, purple, cyan, orange.
- Interface font size and diff font size.
- Custom interface font and monospace font (with live sample and reset).
- **Custom colour themes**: duplicate the current theme, edit every colour token (surfaces & text,
  graph lanes, diff, syntax, search) on a dark or light base, live preview, contrast warnings,
  import / export theme files, delete.

### Editor & Diff
- Default diff view (unified / split), tab size, context lines, show whitespace changes, word wrap,
  syntax highlighting.
- External diff tool and merge tool commands.
- Terminal and editor commands for "Open in…".

### Git Configuration (writes to global `~/.gitconfig`)
- User name and email.
- Pull strategy: merge, rebase or fast-forward only.
- Auto-prune on fetch.
- **Commit signing**: on/off, format GPG (OpenPGP) or SSH, key picker listing GPG secret keys,
  `~/.ssh/*.pub` files and SSH-agent keys (or a custom value), **Test signing** button.
- Git LFS installed / not detected.

### Hosting
- GitHub sign-in / token / Enterprise host; GitLab and Gitea instances and tokens.

### Keybindings
- View every action with its shortcut; click to rebind (Esc cancels, Backspace clears).
- Conflict detection between shortcuts; reset one or all to defaults.

### About & Updates
- Version and release history link.
- **In-app updater** (.deb, .rpm, AppImage, macOS, Windows): check now, release notes, download
  progress, "Update & Restart", "Later", **skip this version** (and stop skipping), check on
  startup.
- The Flatpak bundle can't replace itself: it shows the new version and opens the download page.
- Detects package-manager installs (e.g. AUR) and dev builds and leaves updates to them.

---

## 14. Internationalization

- Full UI in **English** and **Polish**, following the system language by default.
- Proper plural forms and localized relative dates.

---

## 15. Platform & distribution

- Linux (Wayland-first, X11 too), macOS (universal Intel + Apple Silicon) and Windows.
- Automatic WebKitGTK workarounds for Wayland and NVIDIA GPUs.
- Packages: AUR (`twig-bin`), `.deb` and `.rpm` (x86_64 and ARM64), AppImage, Flatpak
  bundles, macOS `.dmg`, winget (`hoxton314.Twig`) and a Windows installer.
- Small footprint (about 13 MB `.deb`, 6 MB Windows installer).
- Reads via libgit2 in-process; all writes go through the system `git`, so hooks, LFS, signing and
  credential helpers behave exactly as on the command line.
- Dangerous-input safety: refs starting with `-` are rejected and paths are always passed after `--`.
