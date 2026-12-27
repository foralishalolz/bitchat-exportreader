import { useState, type FormEvent } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  LoaderCircle,
  LockKeyhole,
  Mail,
  MessagesSquare as FileReaderIcon,
  ShieldCheck,
  Database,
} from "lucide-react";
import { Brand, Constellation } from "../../ui/Brand";
import { connect, errorText, fixedProject, forget, need, project } from "../../cloud/client";
const migrations = import.meta.glob<string>("../../../supabase/migrations/*.sql", {
  query: "?raw",
  import: "default",
  eager: true,
});
const schema = [
  "begin;",
  ...Object.keys(migrations)
    .sort()
    .map((k) => migrations[k]),
  "commit;",
].join("\n");

type Mode = "in" | "up" | "reset" | "recover" | "connect";
const titles: Record<Mode, [string, string, string]> = {
  in: ["Sign in", "Access your cases and team workspace.", "Sign in"],
  up: ["Create account", "Use the email address linked to your case invitations.", "Create account"],
  reset: ["Reset password", "Enter your account email to get a reset link.", "Send reset link"],
  recover: ["New password", "Choose a new password for your account.", "Update password"],
  connect: [
    "Connect workspace",
    "Link a Supabase project to open Casefile on this device.",
    "Connect workspace",
  ],
};
const editor = "https://supabase.com/dashboard/projects";

export function AuthView({
  recovery = false,
  complete,
  initialError = "",
}: {
  recovery?: boolean;
  complete?: () => void;
  initialError?: string;
}) {
  const [mode, setMode] = useState<Mode>(!project ? "connect" : recovery ? "recover" : "in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);
  const [notice, setNotice] = useState("");
  const [title, subtitle, action] = titles[mode];
  const setup = mode === "connect";
  const match = url.trim().match(/^https:\/\/([a-z0-9]{15,32})\.supabase\.co\/?$/);
  const dashboard = match ? "https://supabase.com/dashboard/project/" + match[1] + "/sql/new" : editor;
  function go(next: Mode) {
    setMode(next);
    setPassword("");
    setShow(false);
    setError("");
    setNotice("");
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    const creds = { email: email.trim(), password };
    const redirect = location.origin + "/";
    try {
      if (setup) return await connect({ url, key });
      const auth = need().auth;
      if (mode === "up") {
        const { error, data } = await auth.signUp({ ...creds, options: { emailRedirectTo: redirect } });
        if (error) throw error;
        if (!data.session) {
          go("in");
          setNotice("Check your inbox to confirm your address, then sign in.");
        }
      } else if (mode === "reset") {
        const { error } = await auth.resetPasswordForEmail(creds.email, { redirectTo: redirect });
        if (error) throw error;
        go("in");
        setNotice("If an account exists, check your inbox for a reset link.");
      } else if (mode === "recover") {
        const { error } = await auth.updateUser({ password });
        if (error) throw error;
        complete?.();
      } else {
        const { error } = await auth.signInWithPassword(creds);
        if (error) throw error;
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="access">
      <section className="visual">
        <Brand />
        <Constellation />
        <div className="figure">
          <span className="eyebrow">FIG. 01 &nbsp; / &nbsp; LINK ANALYSIS</span>
          <i />
          <span>+</span>
        </div>
      </section>
      <section className="gate">
        <div className="auth">
          <div className="eyebrow toplabel">
            {setup ? <Database /> : <LockKeyhole />}
            {setup ? "WORKSPACE SETUP" : "SECURE ACCESS"}
          </div>
          <h1>
            {title}
            <span className="period">.</span>
          </h1>
          <p className="sub">{subtitle}</p>
          {setup && fixedProject ? (
            <p role="alert">
              Invalid deployment configuration. Check the two public Vite variables in Vercel and redeploy.
            </p>
          ) : (
            <form onSubmit={submit}>
              {setup ? (
                <>
                  <label>
                    Project URL
                    <input
                      required
                      autoComplete="off"
                      type="url"
                      value={url}
                      placeholder="https://yourprojectref.supabase.co"
                      onChange={(e) => setUrl(e.target.value)}
                    />
                  </label>
                  <label>
                    Public anon key
                    <input
                      required
                      type="password"
                      autoComplete="off"
                      value={key}
                      onChange={(e) => setKey(e.target.value)}
                      placeholder="Anon or publishable key"
                    />
                  </label>
                  <div className="setuphint">
                    <p>
                      For a new project, run the migration once in the SQL Editor. Enable email confirmation
                      and set the Auth Site URL to <strong>{location.origin}</strong>.
                    </p>
                    <div className="row">
                      <button
                        type="button"
                        className="small"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(schema);
                            setCopied(true);
                            setTimeout(() => setCopied(false), 2400);
                          } catch {
                            setError("Copy unavailable. Download the SQL file below.");
                          }
                        }}
                      >
                        {copied ? <Check /> : <Copy />}
                        {copied ? "Copied" : "Copy SQL"}
                      </button>
                      <a href={dashboard} target="_blank" rel="noreferrer">
                        Supabase <ArrowUpRight />
                      </a>
                      <a
                        download="casefile.sql"
                        href={"data:text/plain;charset=utf-8," + encodeURIComponent(schema)}
                      >
                        Download SQL
                      </a>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  {mode !== "recover" && (
                    <label>
                      Email address
                      <div className="field">
                        <Mail />
                        <input
                          required
                          type="email"
                          autoComplete="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="name@example.com"
                        />
                      </div>
                    </label>
                  )}
                  {mode !== "reset" && (
                    <div>
                      <div className="row between">
                        <label htmlFor="pw">{mode === "recover" ? "New password" : "Password"}</label>
                        {mode === "in" && (
                          <button type="button" className="link" onClick={() => go("reset")}>
                            Forgot password?
                          </button>
                        )}
                      </div>
                      <div className="field">
                        <LockKeyhole />
                        <input
                          type={show ? "text" : "password"}
                          id="pw"
                          required
                          minLength={mode === "in" ? 1 : 8}
                          autoComplete={mode === "in" ? "current-password" : "new-password"}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder={mode === "in" ? "Enter your password" : "At least 8 characters"}
                        />
                        <button
                          className="icon"
                          type="button"
                          aria-label={show ? "Hide password" : "Show password"}
                          onClick={() => setShow(!show)}
                        >
                          {show ? <EyeOff /> : <Eye />}
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
              {error && <div role="alert">{error}</div>}
              {notice && <div role="status">{notice}</div>}
              <button className="primary wide" disabled={busy}>
                {busy ? (
                  <LoaderCircle className="spin" />
                ) : (
                  <>
                    {action}
                    <ArrowRight />
                  </>
                )}
              </button>
            </form>
          )}
          {(mode === "in" || setup) && (
            <a className="reader-link" href="/reader/index.html">
              <FileReaderIcon /> Read a chat export on this device <ArrowUpRight />
            </a>
          )}
          {!setup && mode !== "recover" && (
            <div className="accountlink">
              {mode === "in" ? "New to Casefile? " : mode === "up" ? "Already registered? " : ""}
              <button className="link" type="button" onClick={() => go(mode === "in" ? "up" : "in")}>
                {mode === "in" ? "Create account" : "Back to sign in"}
              </button>
            </div>
          )}
          {mode === "recover" && (
            <button
              className="link"
              onClick={async () => {
                await need().auth.signOut({ scope: "local" });
                complete?.();
              }}
            >
              Cancel and sign out
            </button>
          )}
          {!setup && !fixedProject && mode !== "recover" && (
            <button className="link switch" type="button" onClick={forget}>
              Switch Supabase project
            </button>
          )}
        </div>
        <div className="secure">
          <ShieldCheck />
          {setup ? "Project settings stay on this device" : "Access restricted by case membership"}
        </div>
      </section>
    </main>
  );
}
