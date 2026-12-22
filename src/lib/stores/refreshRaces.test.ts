/** Requests that finish out of order, or for a tab that is no longer active. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { get, writable } from "svelte/store";
import type { DiffFile, RepoInfo } from "../types/git";

const { ask, toast, tauri } = vi.hoisted(() => {
  const names = [
    "getCommitGraph", "getBranches", "getRepoInfo", "getWorkingStatus", "stashList", "getWorkingDiff",
    "getStagedDiff", "getUnstagedDiff", "getOperationState", "getBisectState", "forcePushWithLease",
    "continueOperation", "saveSession", "saveRepoHistory", "emitSync",
  ];
  return {
    ask: vi.fn(),
    toast: vi.fn(),
    tauri: Object.fromEntries(names.map((n) => [n, vi.fn()])),
  };
});
vi.mock("../tauri", () => tauri);
vi.mock("./toasts", () => ({ toast, toastError: vi.fn() }));
vi.mock("./settings", () => ({ settings: writable({ max_commits: 3, confirm_destructive_ops: true }) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask }));

const g = await import("./graph");
const op = await import("./operation");
const { activeRepoPath, openRepos } = await import("./repos");

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const after = <T>(ms: number, v: T) => wait(ms).then(() => v);
const graph = (p: string) => ({
  entries: [{ commit: { oid: p } }],
  total_lanes: 1,
  refs: {},
  unpushed_oids: [],
  offset: 0,
  has_more: false,
  tips: p,
});
const file = (path: string) => ({ path, status: "modified" });
const none = { kind: "none", conflicts: [] };

beforeEach(() => {
  for (const fn of Object.values(tauri)) fn.mockReset().mockResolvedValue(undefined);
  ask.mockReset();
  toast.mockReset();
  tauri.getCommitGraph.mockImplementation((p: string) => after(20, graph(p)));
  tauri.getBranches.mockResolvedValue([]);
  tauri.stashList.mockResolvedValue([]);
  tauri.getRepoInfo.mockImplementation(async (p: string) => ({ path: p, name: p, head_name: "main" }));
  tauri.getWorkingStatus.mockResolvedValue({ staged: [], unstaged: [] });
  tauri.getOperationState.mockResolvedValue(none);
  g.selectedWorkingFile.set(null);
  activeRepoPath.set(null);
});

describe("refreshing", () => {
  it("a background tab's refresh does not cancel the visible repo's load", async () => {
    activeRepoPath.set("/b");
    const load = g.loadGraph("/b");
    await Promise.all([load, g.refreshAll("/a")]);
    expect(get(g.commitGraph)?.tips).toBe("/b");
  });

  it("refreshAll does not bring back a status older than the one shown", async () => {
    activeRepoPath.set("/a");
    tauri.getCommitGraph.mockImplementation((p: string) => after(40, graph(p)));
    tauri.getWorkingStatus.mockResolvedValueOnce({ staged: [], unstaged: [file("x")] });
    const all = g.refreshAll("/a");
    tauri.getWorkingStatus.mockResolvedValue({ staged: [file("x")], unstaged: [] });
    await g.refreshStatus("/a");
    await all;
    expect(get(g.workingStatus).staged).toHaveLength(1);
    expect(get(g.commitGraph)?.tips).toBe("/a");
  });

  it("the diff of the previous selection does not replace the current one", async () => {
    activeRepoPath.set("/a");
    g.selectedWorkingFile.set({ path: "__all__", area: "unstaged" });
    tauri.getWorkingStatus.mockResolvedValue({ staged: [], unstaged: [file("x"), file("w")] });
    for (const fn of [tauri.getWorkingDiff, tauri.getUnstagedDiff])
      fn.mockImplementation(() => after(20, [{ path: "w" }, { path: "x" }]));
    const refresh = g.refreshStatus("/a");
    await wait(5);
    g.selectedWorkingFile.set({ path: "x", area: "unstaged" });
    g.workingFileDiff.set([{ path: "x" }] as unknown as DiffFile[]);
    await refresh;
    expect(get(g.workingFileDiff)).toEqual([{ path: "x" }]);
  });
});

describe("operations", () => {
  it("a background tab's refresh does not cancel the visible repo's state", async () => {
    tauri.getOperationState.mockImplementation((p: string) =>
      after(20, p === "/b" ? { kind: "merge", conflicts: [] } : none),
    );
    activeRepoPath.set("/b");
    await op.refreshOperation("/a");
    await wait(40);
    expect(get(op.operationState)?.kind).toBe("merge");
  });

  it("reports the repo it ran in, not the tab switched to meanwhile", async () => {
    tauri.getOperationState.mockImplementation(async (p: string) =>
      p === "/a" ? { kind: "rebase", conflicts: [{ path: "x" }] } : none,
    );
    activeRepoPath.set("/a");
    await wait(5);
    tauri.continueOperation.mockImplementation(() => after(20, { success: true, message: "" }));
    const done = op.continueOperation("/a", null);
    activeRepoPath.set("/b");
    await done;
    expect(toast.mock.calls[0][0]).toBe("warning");
  });

  it("force-pushes the repo that was confirmed", async () => {
    activeRepoPath.set("/a");
    ask.mockImplementation(async () => {
      activeRepoPath.set("/b");
      return true;
    });
    tauri.forcePushWithLease.mockResolvedValue({ success: true, message: "" });
    await op.forcePush("/a");
    expect(tauri.forcePushWithLease.mock.calls.map((c) => c[0])).toEqual(["/a"]);
  });

  it("does not show (or act on) the previous tab's operation", async () => {
    tauri.getOperationState.mockImplementation((p: string) =>
      after(20, p === "/a" ? { kind: "merge", conflicts: [] } : none),
    );
    activeRepoPath.set("/a");
    await wait(40);
    expect(get(op.operationState)?.kind).toBe("merge");
    activeRepoPath.set("/b");
    expect(get(op.operationState)).toBeNull();
    await wait(40);
    expect(get(op.operationState)?.kind).toBe("none");
  });

  it("a dialog hides over another tab and goes away with its own", () => {
    const repo = (path: string) => [path, { path } as RepoInfo] as const;
    openRepos.set(new Map([repo("/a"), repo("/b")]));
    op.openConflictResolver("/a", "x.txt");
    expect(op.dialogVisible(get(op.conflictResolver), "/a")).toBe(true);
    expect(op.dialogVisible(get(op.conflictResolver), "/b")).toBe(false);
    openRepos.set(new Map([repo("/b")]));
    expect(get(op.conflictResolver)).toBeNull();
  });
});
