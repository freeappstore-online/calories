import { useCallback, useEffect, useRef, useState } from "react";
import type { RuntimeSession, RuntimeStatus } from "@freeappstore/sdk";
import { exposeTools, type BridgeStatus, type ToolBridge } from "@freeappstore/sdk/bridge";
import { buildRemoteTools, buildTools, DATA_CHANGED_EVENT, type AiDeps } from "./aiTools";
import { fas } from "./fas";
import { ensureEnginesChecked, readyEngines } from "./ocr/engines";
import { runItem } from "./scanLab/run";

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

/** "Allow AI access" toggle: offers the scan lab and food log tools to the FreeAppStore desktop app while on, and the food
 *  log to a remote assistant through mcp.freeappstore.online once the user explicitly connects (never on load). Off by default. */
export function useAiAccess() {
  const [allowed, setAllowed] = useState(loadAllowed);
  const [status, setStatus] = useState<BridgeStatus>("off");
  const bridgeRef = useRef<ToolBridge | null>(null);
  const [signedIn, setSignedIn] = useState(() => !!fas.auth.user);
  const [remote, setRemote] = useState<RemoteStatus>("off");
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const sessionRef = useRef<RuntimeSession | null>(null);

  const stopRemote = useCallback(() => {
    const session = sessionRef.current;
    sessionRef.current = null;
    session?.stop();
    setRemote("off");
    setRemoteError(null);
  }, []);

  const connectRemote = useCallback(() => {
    if (!fas.auth.user) {
      fas.auth.signIn();
      return;
    }
    sessionRef.current?.stop();
    setRemoteError(null);
    try {
      const session = fas.runtime.expose({
        label: /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? "My phone" : "My browser",
        tools: buildRemoteTools(deps),
        onStatus: (s) => {
          if (sessionRef.current !== session) return;
          setRemote(s);
          if (s === "closed" || s === "error") setRemoteError(session.error?.code ?? null);
        },
      });
      sessionRef.current = session;
      setRemote(session.status);
    } catch (e) {
      setRemote("error");
      setRemoteError((e as { code?: string }).code ?? "unavailable");
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, allowed ? "1" : "0");
    } catch {
      /* ignore */
    }
    if (!allowed) {
      bridgeRef.current?.setEnabled(false);
      stopRemote();
      return;
    }
    ensureEnginesChecked();
    if (bridgeRef.current) bridgeRef.current.setEnabled(true);
    // appId: off <id>.freeappstore.online (local dev, preview) the bridge needs it; on the store it is the same
    else bridgeRef.current = exposeTools({ appId: "calories", tools: buildTools(deps), onStatus: setStatus });
  }, [allowed, stopRemote]);

  useEffect(() => fas.auth.onChange((user) => setSignedIn(!!user)), []);

  useEffect(
    () => () => {
      bridgeRef.current?.close();
      bridgeRef.current = null;
      sessionRef.current?.stop();
    },
    [],
  );

  return { allowed, setAllowed, status, signedIn, remote, remoteError, connectRemote, stopRemote };
}
