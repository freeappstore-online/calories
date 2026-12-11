import { useState } from "react";
import { useAuth } from "@freeappstore/sdk/hooks";
import { fas } from "../lib/fas";

/** Platform identity is separate from the nutrition profile and local food log. */
export default function AccountSection() {
  const { user, loading, signIn, signOut } = useAuth(fas);
  const [error, setError] = useState<string | null>(null);

  const changeSession = () => {
    setError(null);
    try {
      if (user) signOut();
      else signIn();
    } catch {
      setError("Could not update your sign-in. Please try again.");
    }
  };

  return (
    <section aria-labelledby="account-heading" className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4 space-y-3">
      <h3 id="account-heading" className="text-sm font-semibold text-[var(--ink)]">FreeAppStore account</h3>
      {loading ? (
        <p role="status" className="text-sm text-[var(--muted)]">Checking your sign-in…</p>
      ) : (
        <>
          <div className="flex items-center gap-3 min-w-0">
            {user?.avatarUrl && <img src={user.avatarUrl} alt="" className="w-10 h-10 rounded-full shrink-0" referrerPolicy="no-referrer" />}
            <div className="min-w-0 flex-1">
              <p className="text-xs text-[var(--muted)]">{user ? "Signed in as" : "Not signed in"}</p>
              {user && <p className="text-sm font-semibold break-all text-[var(--ink)]">@{user.login}</p>}
            </div>
          </div>
          <button
            type="button"
            onClick={changeSession}
            className="text-sm font-medium rounded-lg px-3 py-2 border border-[var(--line-strong)] bg-[var(--paper)] text-[var(--ink)] cursor-pointer"
          >
            {user ? "Sign out" : "Sign in"}
          </button>
          <p className="text-xs text-[var(--muted)]">
            {user
              ? "Signing out stops remote AI access. Your food log and nutrition profile stay in this browser. You can sign in again or use another account."
              : "Sign in with the same FreeAppStore account you connected to your assistant. Your food log and nutrition profile stay in this browser."}
          </p>
        </>
      )}
      {error && <p role="alert" className="text-xs text-[var(--error)]">{error}</p>}
    </section>
  );
}
