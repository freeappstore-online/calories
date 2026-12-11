import { useCallback, useEffect, useRef, useState } from "react";
import type { RuntimeStatus } from "@freeappstore/sdk";
import { exposeTools, type BridgeStatus, type ToolBridge } from "@freeappstore/sdk/bridge";
import { buildRemoteTools, buildTools, DATA_CHANGED_EVENT, type AiDeps } from "./aiTools";
import { fas } from "./fas";
import { ensureEnginesChecked, readyEngines } from "./ocr/engines";
import { runItem } from "./scanLab/run";
import { REMOTE_AUTO_KEY, RemoteAiAccess, type RemoteAccessState } from "./remoteAiAccess";

// Not "calories_…": backups copy every key with that prefix, and restoring a backup must never switch AI access on.
const STORAGE_KEY = "calories-ai-access";

function loadAllowed(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

const deps: AiDeps = {
  rerun: (id, engine) => runItem(id, { engine }),
  readyEngines,
  changed: () => window.dispatchEvent(new Event(DATA_CHANGED_EVENT)),
};

export type RemoteStatus = RuntimeStatus | "off";

/** Desktop access and separately consented, account-bound remote access. Both are off by default. */
export function useAiAccess() {
  const [allowed, setAllowed] = useState(loadAllowed);
  const allowedRef = useRef(allowed);
  allowedRef.current = allowed;
  const [status, setStatus] = useState<BridgeStatus>("off");
  const bridgeRef = useRef<ToolBridge | null>(null);
  const [accountId, setAccountId] = useState(() => fas.auth.user?.id ?? null);
  const [access, setAccess] = useState<RemoteAccessState>({ automatic: false, remote: "off", remoteError: null, preferenceError: null });
  const remoteRef = useRef<RemoteAiAccess | null>(null);

  useEffect(() => {
    const common = () => ({
      label: /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? "My phone" : "My browser",
      tools: buildRemoteTools(deps),
    });
    const remote = new RemoteAiAccess({
      // Access storage inside the controller's guarded calls (it may be blocked by the browser).
      storage: {
        getItem: (key) => localStorage.getItem(key),
        setItem: (key, value) => localStorage.setItem(key, value),
        removeItem: (key) => localStorage.removeItem(key),
      },
      manual: (onStatus) => fas.runtime.expose({ ...common(), onStatus }),
      available: (id, onStatus) => fas.runtime.keepAvailable({ ...common(), accountId: id, onStatus }),
      changed: setAccess,
    });
    remoteRef.current = remote;
    const id = fas.auth.user?.id ?? null;
    remote.configure(allowedRef.current, id);
    setAccountId(id);
    return () => {
      remoteRef.current = null;
      remote.dispose();
    };
  }, []);

  const stopRemote = useCallback(() => remoteRef.current?.stop(), []);

  const setAutomatic = useCallback((on: boolean) => remoteRef.current?.setAutomatic(on), []);

  const connectRemote = useCallback(() => {
    if (!fas.auth.user || access.remoteError === "signed_out") {
      fas.auth.signIn();
      return;
    }
    remoteRef.current?.connect();
  }, [access.remoteError]);

  const changeAllowed = useCallback((on: boolean) => {
    allowedRef.current = on;
    try { localStorage.setItem(STORAGE_KEY, on ? "1" : "0"); } catch { /* handled by remote consent's separate notice */ }
    // Stop remote dispatch immediately, before React runs the effect for the changed setting.
    if (!on) remoteRef.current?.configure(false, fas.auth.user?.id ?? null);
    setAllowed(on);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, allowed ? "1" : "0");
    } catch {
      /* ignore */
    }
    if (!allowed) {
      bridgeRef.current?.setEnabled(false);
      return;
    }
    ensureEnginesChecked();
    if (bridgeRef.current) bridgeRef.current.setEnabled(true);
    // appId: off <id>.freeappstore.online (local dev, preview) the bridge needs it; on the store it is the same
    else bridgeRef.current = exposeTools({ appId: "calories", tools: buildTools(deps), onStatus: setStatus });
  }, [allowed]);

  useEffect(() => {
    remoteRef.current?.configure(allowed, fas.auth.user?.id ?? null);
  }, [allowed]);

  useEffect(() => fas.auth.onChange((user) => {
    const id = user?.id ?? null;
    // Revoke synchronously on logout/account change, including before a state update renders.
    remoteRef.current?.configure(allowedRef.current, id);
    setAccountId(id);
  }), []);

  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY || event.key === null) {
        const on = loadAllowed();
        allowedRef.current = on;
        if (!on) bridgeRef.current?.setEnabled(false);
        remoteRef.current?.configure(on, fas.auth.user?.id ?? null);
        setAllowed(on);
      }
      if (event.key === REMOTE_AUTO_KEY || event.key === null) remoteRef.current?.syncConsent();
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);

  useEffect(
    () => () => {
      bridgeRef.current?.close();
      bridgeRef.current = null;
    },
    [],
  );

  return { allowed, setAllowed: changeAllowed, status, signedIn: !!accountId, remote: access.remote, remoteError: access.remoteError, automatic: access.automatic, preferenceError: access.preferenceError, setAutomatic, connectRemote, stopRemote };
}
