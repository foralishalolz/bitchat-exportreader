# Casefile · Investigator

Phase 1 builds on the supplied React/Vite archive, including its Supabase schema, case types, authentication and role model. This release includes email sign-in, password recovery, case management, invitations, roles, activity history and undo. The old offline workspace and later phase interfaces are excluded from this release. No chat data, API keys or local caches are included.

## Connect a new Supabase project

1. In an empty Supabase project, open SQL Editor and run the entire file `supabase/migrations/20261226102009_casefile.sql` once. The unconfigured app also offers **Copy SQL** and **Download SQL**. Do not run this initial schema over the older archive's database.
2. Under **Authentication → Providers**, enable Email with Confirm email. Under **Authentication → URL Configuration**, set Site URL to the production origin. Allow its root URL for confirmation and password recovery. For local development add `http://localhost:5173/` to redirect URLs.
3. Copy the **Project URL** from Connect. Copy the **anon public** key under **Settings → API Keys → Legacy**, or use the publishable key. Never use any secret key in the web app.
4. In Vercel Project Settings → Environment Variables, set `VITE_SUPABASE_URL` to the URL and `VITE_SUPABASE_ANON_KEY` to the public key. Redeploy for these build-time settings to take effect. For local use, copy .env.example to .env.local. With both variables absent, each device can connect from the setup screen. Browser project settings stay local and cannot change Vercel or other devices.
5. Sign up, verify the address and sign in. Create a case, open Members, and register an invitation. Share your deployed URL separately. Verified users automatically join pending invitations on opening or refreshing the case list. An invitation lasts seven days. Saving one does not send a message.
6. Supabase's default email service limits delivery to project team addresses. For self-serve confirmation and password resets for other users, configure [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp). Do not disable verification to work around this.

## Access model

Admins can edit, close, archive, trash, restore and manage membership. Investigators and viewers can open cases and read activity. Evidence contribution starts with Phase 2. Removing a member revokes future requests. Already rendered content can stay visible until the client refreshes. Each user can create a new, isolated case and becomes its first admin.

The schema protects all 30 application tables with RLS. The authenticated role can select membership-scoped case identifiers. Detail reads and mutations go through a single invoker function backed by a private, strictly authorized transaction. Opening the case list generates a view entry for each visible case. Only the database records the actor. The private bucket has no client policies. No upload or embedding path is enabled. Full-text, trigram, provenance, queue, citation and cost fields are reserved for later releases.

## Run and verify

Use Node 22.12+ or Node 24.

```sh
npm ci
npm test
npm run build
npm run dev
```

The Vitest suite uses PostgreSQL via PGlite with Auth and Storage shims and runs the migration unchanged. Run `tests/hosted-proof.sql` in SQL Editor after migration to exercise two transaction-scoped Auth identities under the authenticated role. It asserts one visible owner case and zero non-member cases, memberships and audit records, and rejects a known-ID detail request. The test rolls back both identities and all rows. It does not exercise email delivery.

This release does not process archives or send anything to AI providers. There are no import or scale acceptance results yet.
