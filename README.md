# Casefile · Investigator

A blank case workspace for authorized investigators. It accepts Telegram exports, WhatsApp chat text, Instagram message JSON, FIRs and document text. Investigators can search original records, verify context, label sources, append corrections, compare matching sender IDs and request cited analysis. No bundled cases, export archives, passwords or keys.

## Upgrade from Phase 1

Run only the missing migrations in order, each in one SQL Editor transaction. The base migration must already be installed. Use the same Supabase project as the production frontend.

1. [Resumable imports](supabase/migrations/20261226152317_case_ingest.sql)
2. [Evidence and reviews](supabase/migrations/20261226152320_evidence_review.sql)
3. [Assistant and queue](supabase/migrations/20261226152322_case_assistant.sql)
4. [Combined chat reader and Instagram](supabase/migrations/20261227050100_conversations.sql)
5. [Workspace, register and search](supabase/migrations/20261227094900_workspace.sql)
6. [Model connections and evidence previews](supabase/migrations/20261227095000_model_connections.sql)
7. [Audit explicit message copy requests](supabase/migrations/20261227101500_reader_copy.sql)

For an existing assistant, update the Edge Function before enabling multiple providers. Deploy the matching frontend last. Pending work for a disconnected provider is cancelled. Each queued request carries its original provider, endpoint and model. A changed destination requires a new key.

Run [the workflow proof](tests/hosted-workflow.sql). Both identities and all temporary evidence roll back. Check that Vault is enabled before using the model settings. Deploy [case-assistant](supabase/functions/case-assistant/index.ts) under that exact name as an Edge Function. With a linked Supabase CLI, run `supabase functions deploy case-assistant` from the project root. Keep [gateway verification](https://supabase.com/docs/guides/functions/auth-headers) enabled. The function independently checks the signed-in user with Supabase Auth before dispatching any work. The project URL, anon key and server key are read only from the Edge runtime's built-in environment. No private value belongs in Vercel. Deploy the Vite app after the migrations.

## Connect a new Supabase project

1. In an empty Supabase project, open SQL Editor and run the entire file `supabase/migrations/20261226102009_casefile.sql` once, then apply the seven upgrade migrations in order. The unconfigured app also offers **Copy SQL** and **Download SQL**. Do not run this initial schema over the older archive's database.
2. Under **Authentication → Providers**, enable Email with Confirm email. Under **Authentication → URL Configuration**, set Site URL to the production origin. Allow its root URL for confirmation and password recovery. For local development add `http://localhost:5173/` to redirect URLs.
3. Copy the **Project URL** from Connect. Copy the **anon public** key under **Settings → API Keys → Legacy**, or use the publishable key. Never use any secret key in the web app.
4. In Vercel Project Settings → Environment Variables, set `VITE_SUPABASE_URL` to the URL and `VITE_SUPABASE_ANON_KEY` to the public key. Redeploy for these build-time settings to take effect. For local use, copy .env.example to .env.local. With both variables absent, each device can connect from the setup screen. Browser project settings stay local and cannot change Vercel or other devices.
5. Sign up, verify the address and sign in. Create a case, open Members, and register an invitation. Share your deployed URL separately. Verified users automatically join pending invitations on opening or refreshing the case list. An invitation lasts seven days. Saving one does not send a message.
6. Supabase's default email service limits delivery to project team addresses. For self-serve confirmation and password resets for other users, configure [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp). Do not disable verification to work around this.

## Access model

Admins can edit, close, archive, trash, restore and manage membership. Investigators and viewers can open cases and read activity. Investigators and admins can import, review and queue work on open cases. Removing a member revokes future requests. Already rendered content can stay visible until the client refreshes. Each user can create a new, isolated case and becomes its first admin.

The schema protects all 32 application tables with RLS. The authenticated role can select membership-scoped case identifiers. Detail reads and mutations go through invoker functions backed by private transactions with membership checks. Opening the case list generates a view entry for each visible case. Only the database records the actor. The private bucket has no client policies. Raw archive uploads, media transfers and embedding generation are disabled.

## Use

1. Create or open a case and select **Imports**. Select one source at a time. Use the same account label each time for a source without an ID. For a WhatsApp file named `_chat.txt`, supply a stable chat name. Dates use IST for WhatsApp and UTC for Telegram without an explicit offset. Choose day or month first for ambiguous WhatsApp dates.
2. Use **Document** for text FIRs, logs, CSV and non-chat JSON. Text blocks preserve original Unicode content including line breaks. CSV and arbitrary JSON are stored as text. PDF, OCR, image, recording and video analysis are outside this release.
3. Review the source hash and counts before importing. The browser worker reads ZIP, JSON or TXT files and writes batches of up to 2,000 records. File limit is 50 MB. ZIP text expansion limit is 150 MB. Individual normalized records over 1.4 MB are rejected. Keep the original export separately. The database stores normalized records and a hash, so this is not a forensic binary archive. Media bytes stay local.
4. A tab-scoped encrypted recovery file can resume after refresh. After closing the tab or losing local storage, choose Resume and reselect the identical source. A cancelled import preserves committed batches. Exact files reuse their job. Overlapping exports skip matching message hashes but keep changed versions.
5. **Evidence** searches sources with full-text search and optional substring matching. A result opens up to five neighboring records on either side. The original index is zero based. The inspector saves a new review version on every correction. Pins, category filters, source trash and undo are case scoped. Shared sender IDs show associations for investigation. They are not identity verification.
6. **Assistant → Model** saves a personal key in Supabase Vault and shows its last four characters. Choose OpenAI, Gemini, DeepSeek, Moonshot Kimi, Meta Muse or OpenRouter, or select an administrator-configured endpoint. Enter the exact model ID available to that account. Examples are editable. One connection per provider is retained across your cases. Save without entering a new key to switch to a previously saved connection. A provider must support its corresponding chat-completions request and respond with the requested JSON. Live model availability and prices vary. Set both per-million token rates in USD for an estimate. Missing usage and unknown rates remain unspecified. Only two OpenAI models have fallback estimates.
7. The browser dispatches queued units while the case is open after visiting Assistant. An accepted unit runs in the Edge background. Reopen Assistant to continue pending work. Pause or cancel queued requests. Running provider calls cannot be withdrawn. A worker timeout is marked for manual retry to avoid accidental duplicate charges. Identical input hashes reuse completed results. Corrections become part of future context. The model does not retrain or modify application code.
8. Use **Save to shared board** to publish an answer inside the case as a brief or hypothesis. Other case members can open its sources. A model correction goes to a separate review draft, which requires an investigator to save it.

## Investigation workspace

- **Records** searches active Telegram, WhatsApp, Instagram and document records, latest reviews and investigator entries, hypotheses and shared briefs together. Use words or quoted phrases, optionally including partial matches. Search also considers sender aliases and label text. Filter by kind, status, category, label and inclusive IST dates. Sort by time, source, type, label, category, status or sender. A new entry uses its creation time unless it has an event time. Undated records fall outside explicit date windows. Saved views retain filters and sort order and rerun against current case records. Find them in **Saved views**.
- **New entry** adds questions, claims, contradictions, gaps, observations, events, identifiers, links or other findings. Attach up to 16 references. Opening an original record lets you review the original and add a linked note. Later edits and removals append revisions. Inspect earlier versions in history. Restore removed entries from the dedicated list. Viewers cannot write.
- **Identifiers** looks for candidate contact details, URLs, payment references, amounts, places and dates on-device, up to 500 results at a time and the first 4,096 characters of each. It can miss matches or produce false positives. **Connections** follows the shortest path through the most recent 1,000 saved link and entity entries. The search uses exact endpoint names and can traverse links in either direction. Use supported links only to exclude unverified links. **Source files** can compare a local original with its stored SHA-256 without uploading bytes.
- **Activity outlook** estimates the volume of recorded messages only. The seven-day horizon starts after the last imported IST date. Exports may be historical. It excludes boundary dates, counts missing days as zero, and uses at most 84 interior days. It requires 58 days, 14 active days and recent activity, with no unfinished imports. It chooses between same-weekday and trailing averages using two earlier weeks and shows the mean absolute forecast error on two held-out weeks. Sparse or incomplete exports can distort these results. The scenario prompt focuses on alternative explanations, indicators and disconfirming checks. No individual risk scoring is performed.

## Asking across sources

1. Pick a saved view or set filters, then choose an editable prompt and **Preview in assistant**. Alternatively, check up to 32 specific records across pages and optionally include references attached to selected findings. Inspect the excerpts. Click a reference to read it. Entering or editing a prompt does not call a provider.
2. A workspace preview counts every matching row. It includes record type and status counts, date bounds, monthly counts for up to 36 recorded months, and statistics for up to 12 largest matching files. The model sees the filters, totals and one page of up to 32 excerpts. Ranking prioritizes representation across files and chats and includes pins. Each page is presented chronologically with original indices, source IDs and timestamp certainty. It is a sample whenever matches exceed the page. The database rebuilds the preview at enqueue and rejects changed excerpts or totals. Use the next page to examine additional matches.
3. For large investigations, save reviewed answers as shared briefs, filter the workspace to briefs and select those together with their supporting records for a second pass. Follow up with the cited sources. The assistant also supports 16 recent records, 16 pins, date-ranked search and one source with context. A question includes up to 1,600 characters per excerpt and review metadata. A follow-up includes the previous question, clarification and up to 3,000 answer characters. The request audit records the exact body sent without authentication headers. Reference validation checks membership in the supplied evidence. Investigators still need to check the meaning of each citation.
4. To use a compatible hosted open model, set the Edge Function secret `CASEFILE_MODEL_URL` to the administrator-approved full HTTPS endpoint ending in `/chat/completions`. Use a public DNS hostname and default port with no credentials, query or fragment. Connections send bearer authentication. Redirects are refused. The setting is optional. The browser cannot supply a replacement destination. Enter the model and personal key in **Assistant → Model**. A browser-local model cannot be reached by a hosted function.

## Read and combine chats

- **Read a chat export on this device** on the sign-in page opens a private, on-device reader at `/reader/index.html`. For offline use, download `Casefile-Reader.html` there or build it with `npm run build` and open `dist/reader/Casefile-Reader.html`. The single file includes the UI, fonts, parser and worker. It needs a modern browser that can run scripts, workers and Web Crypto. The on-device reader sends no case data, does not initialize Supabase and has no AI requests. Sessions and local bookmarks are cleared on reload or close. Use the signed-in **Imports** tab instead for shared storage, review history and case audit logging.
- In **Choose chat files**, select one or more TXT, JSON or ZIP exports. For Telegram Desktop choose JSON as the export format. WhatsApp text exports can include multiple lines per message. Choose a date format before opening if day and month are ambiguous. Each ZIP should contain one platform. Exact duplicate files are skipped within the session. Different files with overlapping messages remain separate sources in this reader.
- **Search all** searches across files. Select a result to open its original conversation, then tap any message to see its details, bookmark it locally or filter to its sender. The case version also searches documents and uses saved review pins. The hosted Copy button requests the original text and records that request before asking the browser to write the clipboard.
- In a conversation, use the search icon or Ctrl/Cmd+F, then choose an older or newer match or **All results**. Tap **Show in timeline** to read surrounding messages. Tap the date or drag the handle on the right to jump by day. Keyboard shortcuts on the handle include up/down for one day, Page Up/Down for 30 days and Home/End for the first/last date. **Chat details** has text sizes and focus mode. Tapping a sender's bubble lets you move that sender to either side for readability.

- For Instagram, export Messages in JSON. Import a ZIP containing the thread folders with message_1.json, message_2.json and any later parts, or choose an individual thread JSON. Supply a consistent account label. Keep separate accounts in separate files. For a standalone part without a thread path, enter a stable chat name. The parser retains part names and indices, millisecond timestamps, names, text, shared links and attachment names. It repairs reversible misencoded UTF-8 and keeps the original fields when repaired. Reactions and binary attachments are excluded. Use a messages-only export under the 50 MB limit. Synthetic IDs for messages without platform IDs depend on timestamp, text, sender, filenames and occurrence within the thread.
- **Chats** opens at the latest message on first use and keeps your reading place as you switch conversations. Scroll either way or jump to the start, end or a date in IST. Ties use source index then internal ID. The reader requests 40 rows at a time and retains at most 200 in view. Tap a long message for its complete contents. The side of a bubble is a display preference. It cannot verify who owns an account.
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
