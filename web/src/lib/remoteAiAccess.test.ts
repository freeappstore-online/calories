import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RuntimeStatus } from "@freeappstore/sdk";
import { buildBackup, parseBackup } from "./backup";
import { REMOTE_AUTO_KEY, RemoteAiAccess, type RemoteAccessState, type RemoteConnection } from "./remoteAiAccess";

class MemoryStorage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

class Connection implements RemoteConnection {
  status: RuntimeStatus = "connecting";
  error: { code: string } | null = null;
  stop = vi.fn(() => this.emit("closed"));
  constructor(private changed: (status: RuntimeStatus) => void) { changed("connecting"); }
  emit(status: RuntimeStatus, code?: string) {
    this.status = status;
    this.error = code ? { code } : null;
    this.changed(status);
  }
}

let store: MemoryStorage;
beforeEach(() => {
  store = new MemoryStorage();
  vi.stubGlobal("localStorage", store);
});

function harness(storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> = store) {
  const connections: Connection[] = [];
  const updates: RemoteAccessState[] = [];
  const create = (changed: (status: RuntimeStatus) => void) => {
    const connection = new Connection(changed);
    connections.push(connection);
    return connection;
  };
  const manual = vi.fn(create);
  const available = vi.fn((_accountId: string, changed: (status: RuntimeStatus) => void) => create(changed));
  const access = new RemoteAiAccess({ storage, manual, available, changed: (state) => updates.push(state) });
  return { access, manual, available, connections, updates, last: () => updates.at(-1)! };
}

describe("remote AI consent and connection ownership", () => {
  it("does not turn an existing desktop permission into remote access", () => {
    store.setItem("calories-ai-access", "1");
    const h = harness();
    h.access.configure(true, "gh:alice");
    expect(h.manual).not.toHaveBeenCalled();
    expect(h.available).not.toHaveBeenCalled();
    expect(h.last()).toMatchObject({ automatic: false, remote: "off" });
  });

  it("requires both the master permission and a signed-in account before remembering consent", () => {
    const h = harness();
    h.access.configure(false, "gh:alice");
    h.access.setAutomatic(true);
    h.access.configure(true, null);
    h.access.setAutomatic(true);
    expect(store.getItem(REMOTE_AUTO_KEY)).toBeNull();
    expect(h.available).not.toHaveBeenCalled();
  });

  it("handles synchronous SDK status callbacks, account restoration, and setup-cleanup-setup", () => {
    const first = harness();
    first.access.configure(true, "gh:alice");
    first.access.setAutomatic(true);
    first.connections[0]!.emit("open");
    expect(first.last()).toEqual({ automatic: true, remote: "open", remoteError: null, preferenceError: null });
    first.access.dispose();
    expect(first.connections[0]!.stop).toHaveBeenCalledOnce();
    const oldCount = first.updates.length;
    first.connections[0]!.emit("error", "old_callback");
    expect(first.updates).toHaveLength(oldCount);

    const restored = harness();
    restored.access.configure(true, null); // auth is still hydrating
    expect(restored.available).not.toHaveBeenCalled();
    restored.access.configure(true, "gh:alice");
    restored.access.configure(true, "gh:alice"); // same principal, including token rotation
    expect(restored.available).toHaveBeenCalledOnce();
    expect(restored.available.mock.calls[0]![0]).toBe("gh:alice");
    restored.access.dispose();
    expect(restored.connections[0]!.stop).toHaveBeenCalledOnce();
  });

  it.each(["stop", "master", "sign-out", "switch"])("revokes remembered access on %s and ignores stale session events", (action) => {
    const h = harness();
    h.access.configure(true, "gh:alice");
    h.access.setAutomatic(true);
    h.connections[0]!.emit("open");
    if (action === "stop") h.access.stop();
    if (action === "master") h.access.configure(false, "gh:alice");
    if (action === "sign-out") h.access.configure(true, null);
    if (action === "switch") h.access.configure(true, "gh:bob");
    expect(h.connections[0]!.stop).toHaveBeenCalledOnce();
    expect(store.getItem(REMOTE_AUTO_KEY)).toBeNull();
    h.connections[0]!.emit("open");
    expect(h.last()).toMatchObject({ automatic: false, remote: "off" });
    h.access.configure(true, "gh:alice");
    expect(h.available).toHaveBeenCalledOnce();
  });

  it("does not follow a different account after a fresh page load", () => {
    store.setItem(REMOTE_AUTO_KEY, JSON.stringify({ version: 1, accountId: "gh:alice" }));
    const h = harness();
    h.access.configure(true, "gh:bob");
    expect(h.available).not.toHaveBeenCalled();
    expect(h.last().automatic).toBe(false);
  });

  it("keeps manual connections temporary and replaces them only after explicit auto consent", () => {
    const h = harness();
    h.access.configure(true, "gh:alice");
    h.access.connect();
    expect(h.manual).toHaveBeenCalledOnce();
    expect(store.getItem(REMOTE_AUTO_KEY)).toBeNull();
    h.access.setAutomatic(true);
    expect(h.connections[0]!.stop).toHaveBeenCalledOnce();
    h.connections[0]!.emit("error", "stale_manual");
    h.connections[1]!.emit("open");
    expect(h.last()).toEqual({ automatic: true, remote: "open", remoteError: null, preferenceError: null });
  });

  it("leaves quota errors visible without app-level retry loops; explicit retry retains auto consent", () => {
    const h = harness();
    h.access.configure(true, "gh:alice");
    h.access.setAutomatic(true);
    h.connections[0]!.emit("error", "global_daily_activation_limit");
    h.access.configure(true, "gh:alice");
    expect(h.available).toHaveBeenCalledOnce();
    expect(h.last()).toEqual({ automatic: true, remote: "error", remoteError: "global_daily_activation_limit", preferenceError: null });
    h.access.connect();
    expect(h.available).toHaveBeenCalledTimes(2);
    expect(h.last()).toMatchObject({ automatic: true, remote: "connecting", remoteError: null });
  });

  it("shares account consent across tabs and stops every automatic session when another tab disables it", () => {
    const first = harness();
    const second = harness();
    first.access.configure(true, "gh:alice");
    second.access.configure(true, "gh:alice");
    first.access.setAutomatic(true);
    second.access.syncConsent();
    expect(second.available).toHaveBeenCalledOnce();
    second.connections[0]!.emit("open");
    first.access.stop();
    second.access.syncConsent();
    expect(second.connections[0]!.stop).toHaveBeenCalledOnce();
    expect(second.last()).toMatchObject({ automatic: false, remote: "off" });
    second.connections[0]!.emit("open");
    expect(second.last().remote).toBe("off");
  });

  it("settles a synchronous failed connection and ignores malformed or inaccessible preferences", () => {
    store.setItem(REMOTE_AUTO_KEY, "true");
    const changed = vi.fn();
    const failed = new RemoteAiAccess({ storage: store, available: vi.fn(), manual: () => { throw { code: "feature_unavailable" }; }, changed });
    failed.configure(true, "gh:alice");
    expect(() => failed.connect()).not.toThrow();
    expect(changed).toHaveBeenLastCalledWith({ automatic: false, remote: "error", remoteError: "feature_unavailable", preferenceError: null });
    const blocked = harness({ getItem() { throw Error("blocked"); }, setItem() { throw Error("blocked"); }, removeItem() { throw Error("blocked"); } });
    blocked.access.configure(true, "gh:alice");
    blocked.access.setAutomatic(true);
    expect(blocked.last()).toMatchObject({ automatic: true, preferenceError: "enable_not_saved" });
    blocked.access.stop();
    expect(blocked.last()).toMatchObject({ automatic: false, remote: "off", preferenceError: "disable_not_saved" });
  });

  it("reads a terminal SDK constructor error after its synchronous status notification", () => {
    const changed = vi.fn();
    const access = new RemoteAiAccess({
      storage: store,
      changed,
      manual: (status) => {
        status("error");
        return { status: "error", error: { code: "offline" }, stop: vi.fn() };
      },
      available: vi.fn(),
    });
    access.configure(true, "gh:alice");
    access.connect();
    expect(changed).toHaveBeenLastCalledWith({ automatic: false, remote: "error", remoteError: "offline", preferenceError: null });
  });

  it("persists a disabled marker if removal fails, and clears persistence warnings after storage recovers", () => {
    store.setItem(REMOTE_AUTO_KEY, JSON.stringify({ version: 1, accountId: "gh:alice" }));
    const cannotRemove = harness({ getItem: (key) => store.getItem(key), setItem: (key, value) => store.setItem(key, value), removeItem() { throw Error("blocked"); } });
    cannotRemove.access.configure(true, "gh:alice");
    cannotRemove.access.stop();
    const restored = harness();
    restored.access.configure(true, "gh:alice");
    expect(restored.available).not.toHaveBeenCalled();
    expect(cannotRemove.last().preferenceError).toBeNull();

    let failing = true;
    const recovers = harness({ getItem: (key) => store.getItem(key), removeItem: (key) => store.removeItem(key), setItem: (key, value) => { if (failing) throw Error("full"); store.setItem(key, value); } });
    recovers.access.configure(true, "gh:alice");
    recovers.access.setAutomatic(true);
    expect(recovers.last().preferenceError).toBe("enable_not_saved");
    failing = false;
    recovers.access.setAutomatic(true);
    expect(recovers.last().preferenceError).toBeNull();
  });

  it("cannot export or import the remote consent as food backup data", () => {
    const h = harness();
    h.access.configure(true, "gh:alice");
    h.access.setAutomatic(true);
    store.setItem("calories_goals", JSON.stringify({ calories: 2000 }));
    expect(buildBackup().data).toEqual({ calories_goals: { calories: 2000 } });
    expect(parseBackup(JSON.stringify({ app: "calories", version: 1, data: { [REMOTE_AUTO_KEY]: { version: 1, accountId: "gh:alice" } } }))).toMatchObject({ ok: false });
  });
});
