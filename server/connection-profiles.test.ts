import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginHookContext } from "@getpaseo/plugin/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseConnectionProfiles, selectConnectionProfiles } from "../shared/connection-profiles";
import { absentPi } from "./fakes.test-support";
import { Service } from "./service";
import { defaultAccount, StateStore } from "./state";

const profile = { id: "codex-abcdef123456", family: "codex", label: "Work", disabled: false };
const file = { format: "paseo-account-relay", version: 1, accounts: [profile] };

describe("connection profiles", () => {
  let root: string;
  let store: StateStore;
  let service: Service;
  const usage = vi.fn().mockResolvedValue({
    fetchedAt: "2026-01-01T00:00:00.000Z",
    windows: [],
    error: null,
    cached: false,
    resets: null,
  });

  beforeEach(async () => {
    usage.mockClear();
    root = await mkdtemp(join(tmpdir(), "relay-profiles-"));
    vi.stubEnv("PASEO_HOME", root);
    store = new StateStore(join(root, "state.json"));
    service = new Service({
      claude: { ...absentPi(), family: "claude" },
      codex: { ...absentPi(), family: "codex", usage },
      pi: absentPi(),
    }, store);
  });

  afterEach(async () => {
    await service.stop();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  it("adds signed-out profiles once and keeps local credentials and names on reimport", async () => {
    const imports = await Promise.all([service.importConnections(JSON.stringify(file)), service.importConnections(JSON.stringify(file))]);
    expect(imports).toEqual([{ added: 1, skipped: 0 }, { added: 0, skipped: 1 }]);
    expect((await store.read()).accounts).toMatchObject([{ ...profile, signedIn: false, requiresSignIn: true }]);
    expect(defaultAccount(await store.read(), "codex")).toBeUndefined();
    await service.refreshUsage(profile.id, true, true);
    expect(usage).not.toHaveBeenCalled();

    await store.update((draft) => {
      const account = draft.accounts[0]!;
      account.label = "Local name";
      account.identity = "chatgpt|local-workspace|local@example.com";
      account.email = "local@example.com";
      account.signedIn = true;
      delete account.requiresSignIn;
    });
    await service.importConnections(JSON.stringify(file));
    expect((await store.read()).accounts[0]).toMatchObject({ label: "Local name", signedIn: true });
    expect(await service.exportConnections()).toEqual({
      ...file,
      accounts: [{ ...profile, label: "Local name" }],
    });
  });

  it("rejects credential fields and invalid or duplicate IDs before writing anything", async () => {
    for (const accounts of [
      [profile, { ...profile, refreshToken: "never-accept-this" }],
      [{ ...profile, id: "codex-../../auth.json" }],
      [profile, { ...profile, label: "Duplicate ID" }],
    ]) {
      await expect(service.importConnections(JSON.stringify({ ...file, accounts }))).rejects.toThrow("invalid connection profiles");
    }
    expect((await store.read()).accounts).toEqual([]);
  });

  it("transfers selected profiles to a fresh daemon using Windows-style JSON text", async () => {
    const claude = { family: "claude", id: "claude-abcdef123456", label: "Công việc", disabled: true };
    await service.importConnections(JSON.stringify({ ...file, accounts: [profile, claude] }));
    const exported = selectConnectionProfiles(await service.exportConnections(), new Set([claude.id]));
    const windowsJson = "\uFEFF" + JSON.stringify(exported, null, 2).replace(/\n/g, "\r\n");
    const destination = new StateStore(join(root, "destination", "state.json"));
    const fresh = new Service({ claude: { ...absentPi(), family: "claude" }, codex: { ...absentPi(), family: "codex" }, pi: absentPi() }, destination);
    expect(parseConnectionProfiles(windowsJson)).toEqual({ ...file, accounts: [claude] });
    expect(await fresh.importConnections(windowsJson)).toEqual({ added: 1, skipped: 0 });
    expect((await destination.read()).accounts).toMatchObject([{ ...claude, signedIn: false, requiresSignIn: true }]);
    expect(await fresh.importConnections(windowsJson)).toEqual({ added: 0, skipped: 1 });
    await fresh.stop();
  });

  it("reuses ZeroSub's original login after cutover, including already imported profiles", async () => {
    const legacyHome = join(root, "zerosub", "homes", profile.id);
    const credentials = JSON.stringify({ auth_mode: "chatgpt", tokens: { access_token: "fixture" } });
    await mkdir(legacyHome, { recursive: true });
    await writeFile(join(legacyHome, "auth.json"), credentials);
    const legacyStore = new StateStore(join(root, "zerosub", "state.json"));
    const other = { ...profile, id: "codex-abcdef654321" };
    const linkedHome = join(root, "zerosub", "homes", other.id);
    await symlink(legacyHome, linkedHome, "dir");
    await legacyStore.update((draft) => {
      for (const [item, home] of [[profile, legacyHome], [other, linkedHome]] as const) {
        draft.accounts.push({
          ...item, family: "codex", kind: "managed", auth: "subscription", autoLabel: false,
          home, signedIn: true, identity: `fixture|${item.id}`, plan: "plus",
          email: null, organization: null, limitedUntil: null, limitKind: null, limitedAt: null,
          modelLimits: {}, createdAt: "2026-01-01T00:00:00.000Z",
        });
      }
    });

    expect((await service.listLegacyConnections()).accounts.map(({ id }) => id)).toEqual([profile.id, other.id]);
    expect(await service.importLegacyConnections(() => false, [profile.id])).toEqual({ added: 1, skipped: 0, reused: 0 });
    await store.update((draft) => { draft.accounts[0]!.label = "Local label"; });
    expect(await service.importLegacyConnections(() => true)).toEqual({ added: 1, skipped: 0, reused: 1 });
    expect((await store.read()).accounts).toMatchObject([
      { id: profile.id, home: legacyHome, label: "Local label", signedIn: true },
      { id: other.id, signedIn: false, requiresSignIn: true },
    ]);
    expect((await store.read()).accounts[0]!.requiresSignIn).toBeUndefined();
    expect(await service.importLegacyConnections(() => true)).toEqual({ added: 0, skipped: 2, reused: 0 });
    expect(await readFile(join(legacyHome, "auth.json"), "utf8")).toBe(credentials);
    expect((await service.exportConnections()).accounts[0]).toEqual({ ...profile, label: "Local label" });
    expect(usage).not.toHaveBeenCalled();
  });

  it("requires interactive sign-in after a managed Codex refresh rejection", async () => {
    await service.importConnections(JSON.stringify(file));
    await store.update((draft) => {
      draft.accounts[0]!.signedIn = true;
      delete draft.accounts[0]!.requiresSignIn;
    });
    usage.mockResolvedValueOnce({
      fetchedAt: "2026-01-01T00:00:00.000Z",
      windows: [], error: "Sign in again", cached: false, resets: null, refreshRejected: true,
    });

    await service.refreshUsage(profile.id, true);
    expect((await new StateStore(join(root, "state.json")).read()).accounts[0]).toMatchObject({
      signedIn: false, requiresSignIn: true,
    });
    await service.refreshUsage(profile.id, true, true);
    expect(usage).toHaveBeenCalledTimes(1);
  });

  it("defers Codex usage while a turn is running on the account", async () => {
    await service.importConnections(JSON.stringify(file));
    await store.update((draft) => {
      draft.accounts[0]!.signedIn = true;
      delete draft.accounts[0]!.requiresSignIn;
      draft.sessions.agent = { accountId: profile.id, family: "codex", openedAt: "2026-01-01T00:00:00.000Z" };
    });
    const paseo = { config: { get: async () => ({ config: {} }) } } as PluginHookContext["paseo"];
    await service.onTurnStarted({ id: "agent", provider: "codex" }, { paseo, signal: new AbortController().signal });

    await service.refreshUsage(profile.id, true);
    expect(usage).not.toHaveBeenCalled();
    await service.onAgentClosed("agent");
    await service.refreshUsage(profile.id, true);
    expect(usage).toHaveBeenCalledTimes(1);
  });
});
