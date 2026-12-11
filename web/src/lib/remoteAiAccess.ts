import type { RuntimeStatus } from "@freeappstore/sdk";

// Backups copy calories_ keys. Restoring a food backup must never enable remote access.
export const REMOTE_AUTO_KEY = "calories-remote-ai-auto";

export interface RemoteConnection {
  readonly status: RuntimeStatus;
  readonly error: { code: string } | null;
  stop(): void;
}

export interface RemoteAccessState {
  automatic: boolean;
  remote: RuntimeStatus | "off";
  remoteError: string | null;
  preferenceError: "enable_not_saved" | "disable_not_saved" | null;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type StatusChanged = (status: RuntimeStatus) => void;

export interface RemoteAccessHost {
  storage: Store;
  manual(onStatus: StatusChanged): RemoteConnection;
  available(accountId: string, onStatus: StatusChanged): RemoteConnection;
  changed(state: RemoteAccessState): void;
}

function rememberedAccount(storage: Store): string | null {
  try {
    const value: unknown = JSON.parse(storage.getItem(REMOTE_AUTO_KEY) ?? "null");
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const { version, accountId } = value as { version?: unknown; accountId?: unknown };
    return version === 1 && typeof accountId === "string" && accountId.length > 0 && accountId.length <= 256 ? accountId : null;
  } catch {
    return null;
  }
}

/** Account-bound consent and session ownership; the SDK owns availability/retry timers. */
export class RemoteAiAccess {
  private accountId: string | null = null;
  private allowed = false;
  private consent: string | null;
  private connection: RemoteConnection | null = null;
  private kind: "manual" | "automatic" | null = null;
  private generation = 0;
  private disposed = false;
  private state: RemoteAccessState = { automatic: false, remote: "off", remoteError: null, preferenceError: null };

  constructor(private readonly host: RemoteAccessHost) {
    this.consent = rememberedAccount(host.storage);
  }

  private emit(patch: Partial<RemoteAccessState> = {}): void {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch, automatic: !!this.accountId && this.consent === this.accountId };
    this.host.changed(this.state);
  }

  private remember(accountId: string | null): void {
    this.consent = accountId;
    try {
      if (accountId) this.host.storage.setItem(REMOTE_AUTO_KEY, JSON.stringify({ version: 1, accountId }));
      else this.host.storage.removeItem(REMOTE_AUTO_KEY);
      this.state = { ...this.state, preferenceError: null };
    } catch {
      if (!accountId) {
        try {
          // Some stores refuse removal but still allow overwriting with a disabled marker.
          this.host.storage.setItem(REMOTE_AUTO_KEY, JSON.stringify({ version: 1, accountId: null }));
          this.state = { ...this.state, preferenceError: null };
          return;
        } catch {
          // The current connection still stops immediately, but persistence cannot be promised.
        }
      }
      this.state = { ...this.state, preferenceError: accountId ? "enable_not_saved" : "disable_not_saved" };
    }
  }

  private close(): void {
    this.generation++;
    const connection = this.connection;
    this.connection = null;
    this.kind = null;
    connection?.stop();
  }

  /** Initial signed-out auth hydration keeps remembered consent; an observed logout/switch revokes it. */
  configure(allowed: boolean, accountId: string | null): void {
    if (this.disposed) return;
    const changedAccount = this.accountId !== accountId;
    if ((this.accountId && changedAccount) || !allowed) this.remember(null);
    if (changedAccount || !allowed) {
      this.close();
      this.state = { ...this.state, remote: "off", remoteError: null };
    }
    this.accountId = accountId;
    this.allowed = allowed;
    if (!allowed || !accountId) {
      this.emit({ remote: "off", remoteError: null });
      return;
    }
    if (this.consent === accountId && this.kind !== "automatic") this.start("automatic");
    else this.emit();
  }

  setAutomatic(on: boolean): void {
    if (this.disposed) return;
    if (!on) {
      this.remember(null);
      this.close();
      this.emit({ remote: "off", remoteError: null });
    } else if (this.allowed && this.accountId) {
      this.remember(this.accountId);
      this.start("automatic");
    }
  }

  /** A settings change in another tab must revoke its automatic session here too. */
  syncConsent(): void {
    if (this.disposed) return;
    const consent = rememberedAccount(this.host.storage);
    if (consent === this.consent) return;
    this.consent = consent;
    if (this.kind === "automatic") {
      this.close();
      this.state = { ...this.state, remote: "off", remoteError: null };
    }
    if (this.allowed && this.accountId && consent === this.accountId) this.start("automatic");
    else this.emit();
  }

  /** Explicit retry does not change the remembered consent or silently opt manual users in. */
  connect(): void {
    if (!this.disposed && this.allowed && this.accountId) this.start(this.consent === this.accountId ? "automatic" : "manual");
  }

  /** Stop revokes automatic consent too, so a later page restore cannot undo the user's stop. */
  stop(): void {
    this.setAutomatic(false);
  }

  private start(kind: "manual" | "automatic"): void {
    this.close();
    this.kind = kind;
    const generation = this.generation;
    this.emit({ remote: "connecting", remoteError: null });
    if (this.disposed || generation !== this.generation) return;
    const changed = (status: RuntimeStatus) => {
      if (this.disposed || generation !== this.generation) return;
      this.emit({ remote: status, remoteError: status === "closed" || status === "error" ? this.connection?.error?.code ?? null : null });
    };
    try {
      // Some SDK status callbacks run synchronously before the factory returns.
      const connection = kind === "automatic" ? this.host.available(this.accountId!, changed) : this.host.manual(changed);
      if (this.disposed || generation !== this.generation) {
        connection.stop();
        return;
      }
      this.connection = connection;
      changed(connection.status);
    } catch (error) {
      if (this.disposed || generation !== this.generation) return;
      this.emit({ remote: "error", remoteError: (error as { code?: string })?.code ?? "unavailable" });
    }
  }

  /** Unmount stops this connection but preserves the account's explicit choice for the next visit. */
  dispose(): void {
    this.disposed = true;
    this.close();
  }
}
