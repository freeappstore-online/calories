import { useMemo, useState } from "react";
import type { BridgeStatus } from "@freeappstore/sdk/bridge";
import type { useAiAccess } from "../lib/useAiAccess";
import { activationLimitReset } from "../lib/remoteQuota";

const DESKTOP_URL = "https://freeappstore.online/download";
const MCP_URL = "https://mcp.freeappstore.online/mcp";
const GUIDE_URL = "https://freeappstore.online/connect-ai#permissions";

const STATUS: Record<BridgeStatus, { label: string; dot: string }> = {
  off: { label: "Off", dot: "var(--muted)" },
  connecting: { label: "Desktop app not running", dot: "var(--warning)" },
  connected: { label: "Desktop app connected", dot: "var(--success)" },
  rejected: { label: "Rejected by the desktop app", dot: "var(--error)" },
};

const REMOTE_ERRORS: Record<string, string> = {
  global_daily_activation_limit: "The shared remote AI pilot allowance is reached",
  daily_activation_limit: "Your account’s daily remote AI allowance is reached",
  session_limit_stop_another_session: "Too many open sessions; stop one on another device",
  signed_out: "Signed out",
  page_hidden: "Stopped when the page was closed",
  page_frozen: "Waiting for this app to return",
  credential_changed: "Refreshing this account’s connection",
  offline: "Waiting for a network connection",
  reconnect_exhausted: "Automatic reconnect paused; try again when the connection is stable",
  availability_retry_exhausted: "Automatic reconnect paused; try again when the connection is stable",
  account_changed: "Account changed; enable automatic access again for this account",
};

type AiAccessSettingsProps = ReturnType<typeof useAiAccess>;

/** Hosted availability requires its own explicit, account-bound consent. */
function RemoteAccess({ allowed, signedIn, remote, remoteError, automatic, preferenceError, setAutomatic, connectRemote, stopRemote }: AiAccessSettingsProps) {
  const [copied, setCopied] = useState(false);
  // Where the clipboard is blocked the address can still be selected by hand
  const copy = () => void navigator.clipboard.writeText(MCP_URL).then(() => setCopied(true), () => undefined);
  const live = remote === "connecting" || remote === "open";
  const needsSignIn = !signedIn || remoteError === "signed_out";
  // Retain the reset corresponding to the reported denial, even if this page stays open overnight.
  const quotaReset = useMemo(() => activationLimitReset(remoteError), [remoteError]);
  const label =
    remote === "connecting"
      ? "Connecting…"
      : remote === "open"
        ? "App session available"
        : remote === "off"
          ? null
          : automatic && remoteError === "page_hidden"
            ? "Waiting for this app to return"
          : (REMOTE_ERRORS[remoteError ?? ""] ?? `Disconnected${remoteError ? ` (${remoteError})` : ""}`);
  return (
    <div className="space-y-2 pt-3" style={{ borderTop: "1px solid var(--line)" }}>
      <h3 className="text-sm font-semibold" style={{ color: "var(--ink)" }}>
        Remote AI (phone or any browser)
      </h3>
      <p className="text-xs" style={{ color: "var(--muted)" }}>
        Let an assistant connected to FreeAppStore (Claude, ChatGPT and others, at mcp.freeappstore.online) read your food log and targets, add foods, and add, change
        or delete entries while this page is running. What it reads goes to that assistant's provider. Scan lab photos are not shared. Turn on automatic access below
        to make this app available whenever you open it, or connect just for now.
      </p>
      <ol className="text-xs list-decimal pl-5 space-y-1" style={{ color: "var(--muted)" }}>
        <li>
          Once: add FreeAppStore to your assistant with the address <code className="[overflow-wrap:anywhere]">{MCP_URL}</code>{" "}
          <button type="button" onClick={copy} className="font-medium underline cursor-pointer text-[var(--accent)]">
            {copied ? "Copied" : "Copy"}
          </button>
          . Use the same FreeAppStore account as
          Calories and allow reading and changing live app data when asked.
        </li>
        <li>Turn on Allow AI access above, then enable automatic access below or tap Connect just for now. Wait for App session available.</li>
        <li>
          Ask your assistant to check its FreeAppStore connection permissions, then "List my open FreeAppStore apps". Once it finds this Calories session,
          ask it to read your log or add a meal.
        </li>
      </ol>
      <label className="flex items-start gap-2 text-sm font-medium cursor-pointer" style={{ color: "var(--ink)" }}>
        <input
          type="checkbox"
          role="switch"
          checked={automatic}
          disabled={!allowed || (needsSignIn && !automatic)}
          onChange={(event) => setAutomatic(event.target.checked)}
          style={{ accentColor: "var(--accent)", marginTop: 3 }}
        />
        Automatically allow remote AI while this app is open
      </label>
      <p className="text-xs" style={{ color: "var(--muted)" }}>
        This separate choice is remembered for your account in this browser. It advertises Calories when you open or return to it, within platform limits.
        Turning it off, signing out, changing accounts or stopping access prevents automatic connections. Closing the page stops this session. A browser
        may suspend an app in the background; commands are not queued while it is unavailable.
        {needsSignIn && " Sign in below to make this account available."}
      </p>
      {preferenceError && (
        <p role="alert" className="text-xs" style={{ color: "var(--warning)" }}>
          {preferenceError === "enable_not_saved"
            ? "This browser could not save automatic access. It applies only to this visit."
            : "Access is stopped now, but automatic access could not be disabled for future visits. Allow site storage, then turn automatic access off again."}
        </p>
      )}
      <details className="text-xs" style={{ color: "var(--muted)" }}>
        <summary className="cursor-pointer">Assistant says access is denied?</summary>
        <p className="mt-1">
          Your assistant needs permission to read live app data (<code>app_read</code>) and to log and correct meals
          (<code>app_write</code>). Deleting an entry also needs <code>app_destructive</code>. An app catalog or a
          read-only connection may only have access to published app information. Check the connector supports and requests live app access, then reconnect
          the account in your assistant and approve those permissions. If they are missing from the approval page, the connector configuration needs updating
          first. Refreshing tools or reconnecting the same configuration will not add them.
        </p>
      </details>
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
          {quotaReset && (
            <p className="text-xs" style={{ color: "var(--muted)" }}>
              {remoteError === "global_daily_activation_limit"
                ? "This allowance is shared across all FreeAppStore accounts. "
                : "This allowance covers your account’s app connections. "}
              Each successful app connection counts, even when an assistant cannot access it. The allowance resets at {quotaReset.toLocaleString(undefined, {
                month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
              })} (00:00 UTC). Reconnecting your assistant does not reset it. Check availability if the allowance has been increased, or try after the reset.
            </p>
          )}
          {remote === "open" && (
            <p className="text-xs" style={{ color: "var(--muted)" }}>
              Assistant access: not verified here. This page is available, but your assistant must have live app permissions to use it. Ask it to list your
              open apps to check its access.
            </p>
          )}
          {automatic && (
            <p className="text-xs" style={{ color: "var(--muted)" }}>
              Automatic access is enabled for this account. Your assistant still needs its own permission to use live app data.
            </p>
          )}
          <button
            type="button"
            onClick={live ? stopRemote : connectRemote}
            className="text-sm font-medium rounded-lg px-3 py-1.5"
            style={{ border: "1px solid var(--line-strong)", color: "var(--ink)", background: "var(--paper)" }}
          >
            {live ? automatic ? "Stop and turn off automatic access" : "Stop" : needsSignIn ? "Sign in to connect remote AI" : quotaReset ? "Check availability" : automatic ? "Retry automatic access" : remote === "off" ? "Connect just for now" : "Connect again"}
          </button>
          {!automatic && (
            <p className="text-xs" style={{ color: "var(--muted)" }}>
              A temporary connection expires after two minutes without assistant activity. Automatic access does not expire just because it is idle.
            </p>
          )}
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
          log, targets and scan lab photos, and can add foods and add, change or delete entries. Your food log is stored in this browser. It is off until you turn it on.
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
