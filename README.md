# Casefile · Investigator

A blank case workspace for authorized investigators. It accepts Telegram exports, WhatsApp chat text, Instagram message JSON, FIRs and document text. Investigators can search original records, verify context, label sources, append corrections, compare matching sender IDs and request cited analysis. No bundled cases, export archives, passwords or keys.

## Upgrade from Phase 1

Run only the missing migrations in order, each in one SQL Editor transaction. The base migration must already be installed. Use the same Supabase project as the production frontend.

1. [Resumable imports](supabase/migrations/20261226152317_case_ingest.sql)
2. [Evidence and reviews](supabase/migrations/20261226152320_evidence_review.sql)
3. [Assistant and queue](supabase/migrations/20261226152322_case_assistant.sql)
4. [Combined chat reader and Instagram](supabase/migrations/20261227050100_conversations.sql)

Run [the workflow proof](tests/hosted-workflow.sql). Both identities and all temporary evidence roll back. Check that Vault is enabled before using the model settings. Deploy [case-assistant](supabase/functions/case-assistant/index.ts) under that exact name as an Edge Function. With a linked Supabase CLI, run `supabase functions deploy case-assistant` from the project root. Keep [gateway verification](https://supabase.com/docs/guides/functions/auth-headers) enabled. The function independently checks the signed-in user with Supabase Auth before dispatching any work. The project URL, anon key and server key are read only from the Edge runtime's built-in environment. No private value belongs in Vercel. Deploy the Vite app after the migrations.

## Connect a new Supabase project

1. In an empty Supabase project, open SQL Editor and run the entire file `supabase/migrations/20261226102009_casefile.sql` once, then apply the four upgrade migrations in order. The unconfigured app also offers **Copy SQL** and **Download SQL**. Do not run this initial schema over the older archive's database.
2. Under **Authentication → Providers**, enable Email with Confirm email. Under **Authentication → URL Configuration**, set Site URL to the production origin. Allow its root URL for confirmation and password recovery. For local development add `http://localhost:5173/` to redirect URLs.
3. Copy the **Project URL** from Connect. Copy the **anon public** key under **Settings → API Keys → Legacy**, or use the publishable key. Never use any secret key in the web app.
4. In Vercel Project Settings → Environment Variables, set `VITE_SUPABASE_URL` to the URL and `VITE_SUPABASE_ANON_KEY` to the public key. Redeploy for these build-time settings to take effect. For local use, copy .env.example to .env.local. With both variables absent, each device can connect from the setup screen. Browser project settings stay local and cannot change Vercel or other devices.
5. Sign up, verify the address and sign in. Create a case, open Members, and register an invitation. Share your deployed URL separately. Verified users automatically join pending invitations on opening or refreshing the case list. An invitation lasts seven days. Saving one does not send a message.
6. Supabase's default email service limits delivery to project team addresses. For self-serve confirmation and password resets for other users, configure [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp). Do not disable verification to work around this.

## Access model

Admins can edit, close, archive, trash, restore and manage membership. Investigators and viewers can open cases and read activity. Investigators and admins can import, review and queue work on open cases. Removing a member revokes future requests. Already rendered content can stay visible until the client refreshes. Each user can create a new, isolated case and becomes its first admin.

The schema protects all 31 application tables with RLS. The authenticated role can select membership-scoped case identifiers. Detail reads and mutations go through invoker functions backed by private transactions with membership checks. Opening the case list generates a view entry for each visible case. Only the database records the actor. The private bucket has no client policies. Raw archive uploads, media transfers and embedding generation are disabled.

## Use

1. Create or open a case and select **Imports**. Select one source at a time. Use the same account label each time for a source without an ID. For a WhatsApp file named `_chat.txt`, supply a stable chat name. Dates use IST for WhatsApp and UTC for Telegram without an explicit offset. Choose day or month first for ambiguous WhatsApp dates.
2. Use **Document** for text FIRs, logs, CSV and non-chat JSON. Text blocks preserve original Unicode content including line breaks. CSV and arbitrary JSON are stored as text. PDF, OCR, image, recording and video analysis are outside this release.
3. Review the source hash and counts before importing. The browser worker reads ZIP, JSON or TXT files and writes batches of up to 2,000 records. File limit is 50 MB. ZIP text expansion limit is 150 MB. Individual normalized records over 1.4 MB are rejected. Keep the original export separately. The database stores normalized records and a hash, so this is not a forensic binary archive. Media bytes stay local.
4. A tab-scoped encrypted recovery file can resume after refresh. After closing the tab or losing local storage, choose Resume and reselect the identical source. A cancelled import preserves committed batches. Exact files reuse their job. Overlapping exports skip matching message hashes but keep changed versions.
5. **Evidence** searches sources with full-text search and optional substring matching. A result opens up to five neighboring records on either side. The original index is zero based. The inspector saves a new review version on every correction. Pins, category filters, source trash and undo are case scoped. Shared sender IDs show associations for investigation. They are not identity verification.
6. **Assistant → Model** stores a personal OpenAI key in Supabase Vault. The screen returns only the last four characters. Choose between two GPT-4.1 variants. A question uses the latest 16 records, 16 pins, up to 16 matching records or a single reference with neighbors. Use the scope selector. Each excerpt is capped at 1,600 characters. A follow-up also includes the selected question and up to 3,000 answer characters. AI requests consume the selected provider account's quota. The answer audit stores the exact provider body without auth headers, estimated price, usage and validated citation IDs. Check pricing constants before rollout.
7. The browser dispatches queued units while the case is open after visiting Assistant. An accepted unit runs in the Edge background. Reopen Assistant to continue pending work. Pause or cancel queued requests. Running provider calls cannot be withdrawn. A worker timeout is marked for manual retry to avoid accidental duplicate charges. Identical input hashes reuse completed results. Corrections become part of future context. The model does not retrain or modify application code.
8. Use **Save to shared board** to publish an answer inside the case as a brief or hypothesis. Other case members can open its sources. A model correction goes to a separate review draft, which requires an investigator to save it.

## Read and combine chats

- For Instagram, export Messages in JSON. Import a ZIP containing the thread folders with message_1.json, message_2.json and any later parts, or choose an individual thread JSON. Supply a consistent account label. Keep separate accounts in separate files. For a standalone part without a thread path, enter a stable chat name. The parser retains part names and indices, millisecond timestamps, names, text, shared links and attachment names. It repairs reversible misencoded UTF-8 and keeps the original fields when repaired. Reactions and binary attachments are excluded. Use a messages-only export under the 50 MB limit. Synthetic IDs for messages without platform IDs depend on timestamp, text, sender, filenames and occurrence within the thread.
- **Chats** opens at the latest message. Scroll either way or jump to the start, end or a date in IST. Ties use source index then internal ID. The reader requests 40 rows at a time and retains at most 200 in view. Tap a long message for its complete contents. The side of a bubble is a display preference. It cannot verify who owns an account.
- Use **Combine chats** to interleave up to 12 active conversations. This view preserves each source. The tab remembers the selected chat IDs. A sender label applies to that sender in that conversation only. A same-name match across other conversations is a lead.
- **Patterns** counts activity, repeated wording of 8 to 160 characters, sender labels, repeated message IDs, media references and time intervals across the selected chats. **Reviews** lists saved notes, disputes and questions. Save a review with “needs context” to share a question with the team. Add a new review to record the answer.
- Use **Select messages** to send up to 16 specific references to the Assistant composer. Review the selection before sending. The server resolves references from active case records. Clicking a citation opens the source inspector and **Read in chat** returns to the original. **Answer clarification** keeps the question and source selection attached.

## Run and verify

Use Node 22.12+ or Node 24.

```sh
npm ci
npm test
SCALE=1 npm test
npm run build
npm run dev
```

The Vitest suite uses PostgreSQL via PGlite with Auth, Vault and Storage shims and runs the migration unchanged. Run `tests/hosted-proof.sql` in SQL Editor after migration to exercise two transaction-scoped Auth identities under the authenticated role. It asserts one visible owner case and zero non-member cases, memberships and audit records, and rejects a known-ID detail request. The test rolls back both identities and all rows. It does not exercise email delivery.

The scale test generates 980 and 229 chats with 143,490 and 19,418 messages and replays every row under different source hashes. Only the local tests create those records. The Edge test substitutes a provider and checks token accounting, request preservation and rejection of unsupported references.

## Deployment boundary

Verify real exports, host isolation, recovery, provider billing and authentication before operational use. Phase 5 capacity meters, full case backup and restore validation remain outstanding. This is not an accredited system for law enforcement. No external intelligence feeds, government systems or internet search agents are connected.
