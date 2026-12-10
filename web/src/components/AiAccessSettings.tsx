import type { BridgeStatus } from "@freeappstore/sdk/bridge";
import type { useAiAccess } from "../lib/useAiAccess";

const DESKTOP_URL = "https://freeappstore.online/download";
const GUIDE_URL = "https://freeappstore.online/connect-ai";

const STATUS: Record<BridgeStatus, { label: string; dot: string }> = {
  off: { label: "Off", dot: "var(--muted)" },
  connecting: { label: "Desktop app not running", dot: "var(--warning)" },
  connected: { label: "Connected", dot: "var(--success)" },
  rejected: { label: "Rejected by the desktop app", dot: "var(--error)" },
};

const REMOTE_ERRORS: Record<string, string> = {
  global_daily_activation_limit: "Today's pilot limit is reached; try again after 00:00 UTC",
  daily_activation_limit: "Your daily limit is reached; try again after 00:00 UTC",
  session_limit_stop_another_session: "Too many open sessions; stop one on another device",
  signed_out: "Signed out",
  page_hidden: "Stopped when the page was closed",
};

type AiAccessSettingsProps = ReturnType<typeof useAiAccess>;

/** The hosted connection: explicit connect, visible status, Stop */
function RemoteAccess({ allowed, signedIn, remote, remoteError, connectRemote, stopRemote }: AiAccessSettingsProps) {
  const live = remote === "connecting" || remote === "open";
  const label =
    remote === "connecting"
      ? "Connecting…"
      : remote === "open"
        ? "Connected"
        : remote === "off"
          ? null
          : (REMOTE_ERRORS[remoteError ?? ""] ?? `Disconnected${remoteError ? ` (${remoteError})` : ""}`);
  return (
    <div className="space-y-2 pt-3" style={{ borderTop: "1px solid var(--line)" }}>
      <h3 className="text-sm font-semibold" style={{ color: "var(--ink)" }}>
        Remote AI (phone or any browser)
      </h3>
      <p className="text-xs" style={{ color: "var(--muted)" }}>
        Let an assistant connected to FreeAppStore (Claude, ChatGPT and others, at mcp.freeappstore.online) read your food log and targets and add entries and
        foods while this page is open. What it reads goes to that assistant's provider. Scan lab photos are not shared. It stays connected until you stop it,
        close the page or leave it unused for two minutes.
      </p>
      <ol className="text-xs list-decimal pl-5 space-y-1" style={{ color: "var(--muted)" }}>
        <li>
          Once: add FreeAppStore to your assistant with the address <code>https://mcp.freeappstore.online/mcp</code> and allow live app access when it asks.
        </li>
        <li>Turn on Allow AI access above, tap Connect remote AI and wait for Connected.</li>
        <li>Ask your assistant: "List my open FreeAppStore apps", then for example "log a flat white for breakfast".</li>
      </ol>
      <p className="text-xs">
        <a href={GUIDE_URL} target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent)" }}>
          Step-by-step for Claude, ChatGPT and others
        </a>
      </p>
      {!allowed ? (
        <p className="text-xs" style={{ color: "var(--muted)" }}>
          Turn on Allow AI access above to connect.
        </p>
      ) : (
        <>
          {label && (
            <p className="text-xs flex items-center gap-1.5" style={{ color: "var(--muted)" }}>
              <span aria-hidden className="inline-block rounded-full" style={{ width: 8, height: 8, background: remote === "open" ? "var(--success)" : live ? "var(--warning)" : "var(--error)" }} />
              <span role="status" aria-live="polite" data-testid="remote-ai-status">
                {label}
              </span>
            </p>
          )}
          <button
            type="button"
            onClick={live ? stopRemote : connectRemote}
            className="text-sm font-medium rounded-lg px-3 py-1.5"
            style={{ border: "1px solid var(--line-strong)", color: "var(--ink)", background: "var(--paper)" }}
          >
            {live ? "Stop" : !signedIn ? "Sign in to connect remote AI" : remote === "off" ? "Connect remote AI" : "Connect again"}
          </button>
        </>
      )}
    </div>
  );
}

/** Profile section: let an AI use the food log (and, on this computer, the scan lab) through the desktop app or a remote connection */
export default function AiAccessSettings(props: AiAccessSettingsProps) {
  const { allowed, setAllowed, status } = props;
  const shown = allowed ? STATUS[status] : STATUS.off;
  return (
    <div id="ai-access" className="rounded-xl p-4 mt-4 space-y-3" style={{ background: "var(--panel)", border: "1px solid var(--line)" }}>
      <div>
        <h2 className="text-sm font-semibold" style={{ color: "var(--ink)" }}>
          AI access
        </h2>
        <p className="text-xs mt-1" style={{ color: "var(--muted)" }}>
          Let an AI on this computer, such as Claude, read and edit your food log and scan lab through the FreeAppStore desktop app. It can see your
          log, targets and scan lab photos, and can add entries and foods. Your data stays in this browser. It is off until you turn it on.
        </p>
        <p className="text-xs mt-1" style={{ color: "var(--muted)" }}>
          On a phone, or without the desktop app, use Remote AI below.
        </p>
      </div>
      <label className="flex items-center gap-2 text-sm font-medium cursor-pointer" style={{ color: "var(--ink)" }}>
        <input type="checkbox" role="switch" checked={allowed} onChange={(e) => setAllowed(e.target.checked)} style={{ accentColor: "var(--accent)", margin: 0 }} />
        Allow AI access
      </label>
      {allowed && (
        <p className="text-xs flex items-center gap-1.5 flex-wrap" style={{ color: "var(--muted)" }}>
          <span aria-hidden className="inline-block rounded-full" style={{ width: 8, height: 8, background: shown.dot }} />
          <span role="status" aria-live="polite" data-testid="ai-status">
            {shown.label}
          </span>
          {status !== "connected" && (
            <a href={DESKTOP_URL} target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent)" }}>
              Install and open the FreeAppStore desktop app
            </a>
          )}
        </p>
      )}
      <RemoteAccess {...props} />
    </div>
  );
}
