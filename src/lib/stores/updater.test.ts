import { beforeEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";

const mocks = vi.hoisted(() => ({
  mode: vi.fn(),
  check: vi.fn(),
  open: vi.fn(),
  relaunch: vi.fn(),
}));
vi.mock("../tauri", () => ({ updaterMode: mocks.mode }));
vi.mock("./settings", async () => {
  const { writable } = await import("svelte/store");
  return { settings: writable({ skipped_update_version: null }), updateSettings: vi.fn() };
});
vi.mock("@tauri-apps/plugin-updater", () => ({ check: mocks.check }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: mocks.open }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: mocks.relaunch }));

const update = { version: "9.9.9", body: "", close: vi.fn(), downloadAndInstall: vi.fn() };

/** The store asks for the mode once, so each test needs a new copy of it. */
async function load(mode: string) {
  mocks.mode.mockResolvedValue(mode);
  return import("./updater");
}

describe("updater", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.check.mockResolvedValue(update);
    mocks.open.mockResolvedValue(undefined);
  });

  it("installs the update and restarts", async () => {
    const u = await load("install");
    await u.checkForUpdates(false);
    expect(get(u.updater)).toMatchObject({ status: "available", bannerVisible: true, downloadOnly: false });
    await u.installUpdate();
    expect(update.downloadAndInstall).toHaveBeenCalledOnce();
    expect(mocks.relaunch).toHaveBeenCalledOnce();
    expect(mocks.open).not.toHaveBeenCalled();
  });

  it("only links to the download in a Flatpak bundle", async () => {
    const u = await load("notify");
    await u.checkForUpdates(false);
    expect(get(u.updater)).toMatchObject({ status: "available", bannerVisible: true, downloadOnly: true });
    await u.installUpdate();
    expect(mocks.open).toHaveBeenCalledWith(`${u.RELEASES_URL}/latest`);
    expect(update.downloadAndInstall).not.toHaveBeenCalled();
    expect(mocks.relaunch).not.toHaveBeenCalled();
    expect(get(u.updater)).toMatchObject({ status: "available", bannerVisible: false });
  });

  it("never checks when a package manager updates Twig", async () => {
    const u = await load("none");
    await u.checkForUpdates(true);
    expect(mocks.check).not.toHaveBeenCalled();
    expect(get(u.updater).status).toBe("unsupported");
  });
});
