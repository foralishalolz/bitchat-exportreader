import { logout } from "./lab/recovery";
import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { LoaderCircle } from "lucide-react";
import { sb } from "./cloud/client";
import { AuthView } from "./views/cloud/AuthView";
import { CasesView } from "./views/cloud/CasesView";

const callback = new URLSearchParams(location.hash.slice(1));
const recoveryLink = callback.get("type") === "recovery";
const callbackError =
  callback.get("error_description") || new URLSearchParams(location.search).get("error_description");
export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [reset, setReset] = useState(recoveryLink);
  useEffect(() => {
    if (!sb) return;
    const { data } = sb.auth.onAuthStateChange((action, next) => {
      if (action === "PASSWORD_RECOVERY") setReset(true);
      if (action === "SIGNED_OUT") {
        logout();
        setReset(false);
      }
      setSession(next);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  if (sb && session === undefined)
    return (
      <main className="loading">
        <LoaderCircle className="spin" aria-label="Checking session" />
      </main>
    );
  if (!session || reset)
    return (
      <AuthView
        recovery={Boolean(reset && session)}
        complete={() => setReset(false)}
        initialError={callbackError ?? ""}
      />
    );
  return <CasesView key={session.user.id} user={session.user} />;
}
