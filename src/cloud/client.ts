import { createClient } from "@supabase/supabase-js";

type Project = { url: string; key: string };
const slot = "casefile.project.v1";
const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();
export const fixedProject = Boolean(url || key);

export function validateProject(input: Project): Project {
  const url = input.url.trim().replace(/\/$/, "");
  const key = input.key.trim();
  if (!/^https:\/\/[a-z0-9]{15,32}\.supabase\.co$/.test(url))
    throw new Error("Use the project URL, such as https://yourprojectref.supabase.co.");
  if (!/^sb_publishable_[a-zA-Z0-9_-]{12,}$/.test(key)) {
    try {
      const parts = key.split(".");
      const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
      if (parts.length !== 3 || payload.role !== "anon" || payload.ref !== new URL(url).hostname.split(".")[0])
        throw Error();
    } catch {
      throw new Error("Use the public anon or publishable key for this project.");
    }
  }
  return { url, key };
}

function configured(): Project | null {
  try {
    return validateProject(fixedProject ? { url, key } : JSON.parse(localStorage.getItem(slot) ?? "null"));
  } catch {
    return null;
  }
}
export const project = configured();
export const sb = project
  ? createClient(project.url, project.key, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: "casefile.auth." + new URL(project.url).hostname,
      },
    })
  : null;

export function need() {
  if (!sb) throw new Error("Connect your Supabase project first.");
  return sb;
}

export async function connect(input: Project) {
  const config = validateProject(input);
  const settings = await fetch(config.url + "/auth/v1/settings", {
    headers: { apikey: config.key },
    signal: AbortSignal.timeout(12000),
  });
  if (!settings.ok) throw new Error("Supabase did not accept these project settings.");
  if (!(await settings.json()).external?.email)
    throw new Error("Enable email sign-in in Supabase Authentication.");
  localStorage.setItem(slot, JSON.stringify(config));
  location.replace("/");
}

export function forget() {
  if (fixedProject) return;
  localStorage.removeItem(slot);
  location.replace("/");
}

export function errorText(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  if (/case_workspace|PGRST202/.test(msg))
    return "The case database is missing. Run the case database migrations in Supabase SQL Editor.";
  if (/not authorized|sending confirmation email|sending recovery email/i.test(msg))
    return "Supabase could not deliver the email. Check the project's SMTP settings or ask the project owner to create your account.";
  if (/failed to fetch|networkerror/i.test(msg))
    return "Cannot reach Supabase. Check your connection and the project status.";
  return msg;
}
