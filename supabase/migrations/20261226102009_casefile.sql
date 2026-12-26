-- CASEFILE · cloud schema (Supabase Postgres)
-- Every case-owned row carries case_id. Access is granted only through case membership (RLS).
-- Original evidence (messages) is append-only: content is guarded by trigger, rows are never deleted.

create schema if not exists extensions;
create extension if not exists vector with schema extensions;
create extension if not exists pg_trgm with schema extensions;
create schema casefile_private;
revoke all on schema casefile_private from public, anon, authenticated;
grant usage on schema casefile_private to authenticated;
set local search_path = public, extensions, pg_catalog;

-- ---------------------------------------------------------------- cases & membership
create table public.cases (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 1 and 160),
  case_type text not null default 'general'
    check (case_type in ('relationship', 'fraud_money', 'missing_person', 'harassment', 'business_dispute', 'crime', 'general')),
  description text not null default '' check(length(description) <= 5000),
  status text not null default 'open' check (status in ('open', 'closed', 'archived')),
  deleted_at timestamptz,
  media_enabled boolean not null default false,
  created_by uuid not null references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.case_members (
  case_id uuid not null references public.cases (id) on delete restrict,
  user_id uuid not null references auth.users (id) on delete restrict,
  role text not null check (role in ('admin', 'investigator', 'viewer')),
  invited_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  primary key (case_id, user_id)
);

create table public.case_invites (
  case_id uuid not null references public.cases (id) on delete restrict,
  email text not null check (email = lower(email) and length(email) between 3 and 320),
  role text not null check (role in ('admin', 'investigator', 'viewer')),
  invited_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  revoked_at timestamptz,
  expires_at timestamptz not null default (now() + interval '7 days'),
  primary key (case_id, email)
);

-- ---------------------------------------------------------------- sources & accounts
create table public.sources (
  unique (case_id, id),
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete restrict,
  kind text not null check (kind in ('telegram_export', 'whatsapp_export', 'screenshot', 'pdf', 'document', 'call_log', 'csv', 'json', 'other')),
  name text not null,
  file_path text,
  deleted_at timestamptz,
  sha256 text,
  byte_size bigint not null default 0 check (byte_size between 0 and 50000000),
  status text not null default 'queued' check (status in ('queued', 'parsed', 'partial', 'failed')),
  errors jsonb not null default '[]'::jsonb,
  created_by uuid references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now(),
  unique (case_id, sha256)
);

create table public.accounts (
  unique (case_id, id),
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete restrict,
  source_id uuid,
  foreign key (case_id, source_id) references public.sources (case_id, id),
  external_key text not null,
  label text not null,
  username text,
  phone text,
  owner_id text,
  owner_from text not null default 'none',
  created_at timestamptz not null default now(),
  unique (case_id, external_key)
);

-- ---------------------------------------------------------------- chats & people
create table public.chats (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete restrict,
  chat_key text not null,
  unique (case_id, chat_key, account_key, chat_id),
  account_key text not null,
  account_id uuid,
  foreign key (case_id, account_id) references public.accounts (case_id, id),
  source_id uuid,
  foreign key (case_id, source_id) references public.sources (case_id, id),
  chat_id text not null,
  name text not null,
  type text not null check (type in ('personal', 'group', 'channel')),
  username text,
  link text,
  unread integer not null default 0,
  creator boolean not null default false,
  participants integer,
  dialog_date timestamptz,
  bio text,
  message_count integer not null default 0,
  first_ts timestamptz,
  last_ts timestamptz,
  status text not null default 'active' check (status in ('active', 'archived', 'trash')),
  keep_locked boolean not null default false,
  category text,
  score integer check (score is null or score between 0 and 100),
  reason text,
  ai_summary text,
  semantic_enabled boolean not null default false,
  deleted_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (case_id, chat_key)
);

create table public.participants (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete restrict,
  sender_key text not null,
  display_name text,
  alias_group text,
  updated_by uuid references auth.users (id),
  updated_at timestamptz not null default now(),
  unique (case_id, sender_key)
);

-- ---------------------------------------------------------------- messages (append-only evidence)
create table public.messages (
  unique (case_id, id),
  id bigint generated always as identity primary key,
  case_id uuid not null references public.cases (id) on delete restrict,
  chat_key text not null,
  account_key text not null,
  chat_id text not null,
  message_id bigint not null,
  sender_id text,
  ts timestamptz not null,
  "text" text not null default '',
  media_type text,
  file_name text,
  views integer,
  flags integer not null default 0,
  source_index integer not null check (source_index >= 0),
  content_hash text not null,
  source_id uuid,
  foreign key (case_id, source_id) references public.sources (case_id, id),
  provenance jsonb not null default '{}'::jsonb,
  order_certain boolean not null default true,
  foreign key (case_id,chat_key,account_key,chat_id) references public.chats(case_id,chat_key,account_key,chat_id),
  created_at timestamptz not null default now(),
  search tsvector generated always as (to_tsvector('simple'::regconfig, coalesce("text", ''))) stored
);

create unique index messages_dedupe on public.messages (case_id, account_key, chat_id, message_id, content_hash);
create index messages_order on public.messages (case_id, chat_key, source_index, id);
create index messages_ts on public.messages (case_id, ts);
create index messages_sender on public.messages (case_id, sender_id);
create index messages_fts on public.messages using gin (search);
create index messages_trgm on public.messages using gin ("text" gin_trgm_ops);

-- Embeddings are opt-in and limited to what fits the free tier: chat summaries, person dossiers,
-- investigator-pinned messages, and explicitly selected chunks of 50-100 messages. Never one vector per message.
create table public.embeddings (
  id bigint generated always as identity primary key,
  case_id uuid not null references public.cases (id) on delete restrict,
  kind text not null check (kind in ('chat_summary', 'person_dossier', 'pinned_message', 'message_chunk')),
  ref text not null,
  message_pks bigint[] not null default '{}',
  embedding vector(1536) not null,
  model text not null,
  created_at timestamptz not null default now(),
  check (case when kind='message_chunk' then cardinality(message_pks) between 50 and 100
              when kind='pinned_message' then cardinality(message_pks)=1
              else cardinality(message_pks)=0 end),
  unique (case_id, kind, ref, model)
);
-- No vector index or client write path. Chunk selection must be explicit before enabling semantic search.

-- ---------------------------------------------------------------- entities & links
create table public.entities (
  unique (case_id, id),
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete restrict,
  kind text not null check (kind in ('username', 'phone', 'email', 'wallet', 'upi_bank', 'url', 'location', 'amount', 'date', 'person', 'organisation', 'other')),
  value text not null,
  value_norm text not null,
  subtype text,
  label text,
  flagged boolean not null default false,
  note text,
  updated_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  unique (case_id, kind, value_norm)
);

create table public.entity_mentions (
  id bigint generated always as identity primary key,
  case_id uuid not null references public.cases (id) on delete restrict,
  entity_id uuid not null,
  foreign key (case_id, entity_id) references public.entities (case_id, id),
  message_pk bigint not null,
  foreign key (case_id, message_pk) references public.messages (case_id, id),
  unique (entity_id, message_pk)
);
create index entity_mentions_msg on public.entity_mentions (message_pk);

-- ---------------------------------------------------------------- investigator work product
create table public.notes (
  deleted_at timestamptz,
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete restrict,
  message_pk bigint not null,
  foreign key (case_id, message_pk) references public.messages (case_id, id),
  pinned boolean not null default false,
  note text,
  reaction text,
  created_by uuid references auth.users (id) default auth.uid(),
  updated_at timestamptz not null default now(),
  unique (case_id, message_pk)
);

create table public.message_edits (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete restrict,
  message_pk bigint not null,
  foreign key (case_id, message_pk) references public.messages (case_id, id),
  original_text text not null,
  edited_text text not null,
  edited_by uuid references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now()
);

create index message_edits_lookup on public.message_edits (case_id, message_pk, created_at);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete restrict,
  ts timestamptz,
  ts_end timestamptz,
  title text not null,
  detail text not null default '',
  kind text not null default 'event',
  severity text not null default 'medium' check (severity in ('high', 'medium', 'low')),
  certainty text not null default 'exact' check (certainty in ('exact', 'inferred', 'uncertain')),
  turning_point boolean not null default false,
  message_refs jsonb not null default '[]'::jsonb,
  origin text not null default 'ai' check (origin in ('ai', 'investigator')),
  created_by uuid references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.relationships (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete restrict,
  person_a text not null,
  person_b text not null,
  kind text not null,
  started_at timestamptz,
  ended_at timestamptz,
  evidence_refs jsonb not null default '[]'::jsonb,
  origin text not null default 'ai' check (origin in ('ai', 'investigator')),
  created_by uuid references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.hypotheses (
  unique (case_id, id),
  deleted_at timestamptz,
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete restrict,
  title text not null,
  statement text not null default '',
  status text not null default 'open' check (status in ('open', 'supported', 'refuted', 'inconclusive')),
  confidence numeric(5, 2) not null default 50 check (confidence between 0 and 100),
  supporting jsonb not null default '[]'::jsonb,
  contradicting jsonb not null default '[]'::jsonb,
  missing_evidence jsonb not null default '[]'::jsonb,
  origin text not null default 'investigator' check (origin in ('ai', 'investigator')),
  created_by uuid references auth.users (id) default auth.uid(),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table public.questions (
  deleted_at timestamptz,
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete restrict,
  text text not null,
  status text not null default 'open' check (status in ('open', 'answered', 'dismissed')),
  answer text,
  origin text not null default 'ai' check (origin in ('ai', 'investigator')),
  related_hypothesis uuid,
  foreign key (case_id, related_hypothesis) references public.hypotheses (case_id, id),
  created_by uuid references auth.users (id) default auth.uid(),
  answered_by uuid references auth.users (id),
  answered_at timestamptz,
  created_at timestamptz not null default now()
);

-- kind = 'fact' is a confirmed case fact (typically an answered question); 'finding' is an analyst conclusion.
create table public.findings (
  deleted_at timestamptz,
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete restrict,
  kind text not null default 'finding' check (kind in ('finding', 'fact')),
  title text not null,
  body text not null default '',
  confidence numeric(5, 2) check (confidence is null or confidence between 0 and 100),
  citations jsonb not null default '[]'::jsonb,
  origin text not null default 'investigator' check (origin in ('ai', 'investigator')),
  created_by uuid references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.watchlists (
  unique (case_id, id),
  deleted_at timestamptz,
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete restrict,
  label text not null,
  kind text not null check (kind in ('keyword', 'entity', 'person')),
  value text not null check (length(value) between 1 and 200),
  enabled boolean not null default true,
  created_by uuid references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.watch_alerts (
  id bigint generated always as identity primary key,
  case_id uuid not null references public.cases (id) on delete restrict,
  watchlist_id uuid not null,
  foreign key (case_id, watchlist_id) references public.watchlists (case_id, id),
  message_pk bigint not null,
  foreign key (case_id, message_pk) references public.messages (case_id, id),
  acknowledged_at timestamptz,
  created_at timestamptz not null default now(),
  unique (watchlist_id, message_pk)
);

create table public.briefs (
  deleted_at timestamptz,
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete restrict,
  title text not null,
  kind text not null default 'brief' check (kind in ('brief', 'investigation', 'dossier', 'report')),
  body text not null default '',
  citations jsonb not null default '[]'::jsonb,
  gaps jsonb not null default '[]'::jsonb,
  mode text not null default 'ai',
  model text,
  created_by uuid references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- resumable jobs, cache, access log
-- Ingest progress is written after every batch. A job that is interrupted resumes from `done`; upserts are idempotent.
create table public.ingest_jobs (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete restrict,
  source_id uuid,
  foreign key (case_id, source_id) references public.sources (case_id, id),
  status text not null default 'queued' check (status in ('queued', 'running', 'paused', 'done', 'failed', 'cancelled')),
  total integer not null default 0,
  done integer not null default 0,
  check (done >= 0 and total >= done),
  cursor jsonb not null default '{}'::jsonb,
  error text,
  created_by uuid references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Analysis is a queue of units. One unit is one Edge Function call (one chat summary, one question, one extraction batch).
create table public.analysis_jobs (
  unique (case_id, id),
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete restrict,
  kind text not null check (kind in ('chat_summaries', 'entity_extraction', 'patterns', 'missing_data', 'psychology', 'hypotheses', 'brief', 'question')),
  params jsonb not null default '{}'::jsonb,
  status text not null default 'queued' check (status in ('queued', 'running', 'paused', 'done', 'failed', 'cancelled')),
  units_total integer not null default 0,
  units_done integer not null default 0 check(units_done between 0 and units_total),
  error text,
  created_by uuid references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.analysis_units (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete restrict,
  job_id uuid not null,
  foreign key (case_id, job_id) references public.analysis_jobs (case_id, id),
  ordinal integer not null,
  input_hash text not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'skipped_cached')),
  result_ref uuid,
  lease_until timestamptz,
  attempts integer not null default 0,
  error text,
  tokens_in integer not null default 0,
  tokens_out integer not null default 0,
  cost_usd_est numeric(10, 5) not null default 0,
  updated_at timestamptz not null default now(),
  unique (job_id, ordinal)
);

-- Results keyed by what they were computed from, so asking again never spends tokens twice.
create table public.ai_cache (
  unique (case_id, id),
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete restrict,
  input_hash text not null,
  prompt_version text not null,
  model text not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  provider text not null,
  unique (case_id, input_hash, prompt_version, model, provider)
);

-- ---------------------------------------------------------------- AI runs, audit, keys
create table public.ai_runs (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete restrict,
  actor uuid not null references auth.users (id),
  action text not null,
  model text not null,
  cited_pks bigint[] not null default '{}',
  request_payload jsonb not null, -- provider body, excluding headers and credentials
  retrieved_pks bigint[] not null default '{}',
  dropped_citations integer not null default 0,
  result jsonb not null default '{}'::jsonb,
  provider text not null,
  prompt_version text not null,
  input_hash text not null,
  tokens_in integer not null default 0,
  tokens_out integer not null default 0,
  cost_usd_est numeric(10, 5) not null default 0,
  created_at timestamptz not null default now()
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  case_id uuid not null references public.cases (id) on delete restrict,
  actor uuid not null references auth.users (id),
  action text not null,
  entity text not null,
  entity_id text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_case on public.audit_log (case_id, created_at);

-- One row per user. Ciphertext only; no policy grants access to clients. Only Edge Functions (service role) touch it.
create table casefile_private.ai_provider_keys (
  user_id uuid primary key references auth.users (id) on delete restrict,
  provider text not null,
  base_url text not null,
  model text not null,
  embed_model text not null default '',
  key_ciphertext text not null,
  key_iv text not null,
  key_last4 text not null check(length(key_last4) = 4),
  updated_at timestamptz not null default now()
);

alter table public.analysis_units add foreign key(case_id,result_ref) references public.ai_cache(case_id,id);
create index active_memberships on public.case_members(user_id,case_id) where removed_at is null;
create index invite_lookup on public.case_invites(email,case_id) where accepted_at is null and revoked_at is null;
create index jobs_by_case on public.ingest_jobs(case_id,status);
create index queue_by_case on public.analysis_jobs(case_id,status);
create index units_by_case on public.analysis_units(case_id,job_id,status,ordinal);
create index runs_by_case on public.ai_runs(case_id,created_at);
create index events_by_case on public.events(case_id,ts);
create index links_by_case on public.relationships(case_id,person_a);
create index findings_by_case on public.findings(case_id,created_at);
create index questions_by_case on public.questions(case_id,status);
create index alerts_by_case on public.watch_alerts(case_id,watchlist_id);
create index mentions_by_case on public.entity_mentions(case_id,entity_id);
create index briefs_by_case on public.briefs(case_id,created_at);

-- Additional evidence can coexist with text archives. Originals stay separate from annotations.
create table public.source_records (
  id bigint generated always as identity primary key,
  case_id uuid not null references public.cases(id),
  source_id uuid not null,
  source_index integer not null check (source_index >= 0),
  ts timestamptz,
  payload jsonb not null,
  content_hash text not null,
  foreign key (case_id,source_id) references public.sources(case_id,id),
  unique (case_id,source_id,source_index,content_hash)
);
create table public.media_files (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id),
  message_pk bigint not null,
  file_path text not null unique,
  byte_size bigint not null check(byte_size between 1 and 50000000),
  deleted_at timestamptz,
  foreign key (case_id,message_pk) references public.messages(case_id,id)
);
create index media_by_case on public.media_files(case_id,message_pk);
insert into storage.buckets(id,name,public,file_size_limit)
values('case-files','case-files',false,50000000);
-- No client policies for storage.objects. Signed transfers require a server grant in a later phase.
alter table casefile_private.ai_provider_keys enable row level security;
revoke all on casefile_private.ai_provider_keys from public, anon, authenticated;

create function casefile_private.my_role(p_case uuid) returns text
language sql stable security definer set search_path = '' as $$
  select m.role from public.case_members m
  join public.cases c on c.id=m.case_id join auth.users u on u.id=m.user_id
  where m.case_id=p_case and m.user_id=(select auth.uid()) and m.removed_at is null
    and u.email_confirmed_at is not null and (c.deleted_at is null or m.role='admin')
$$;

-- Non-sensitive keys can be selected to exercise the RLS boundary. All detail reads
-- go through audited RPCs. The later phases must add explicit operations for new data.
do $policy$
declare t text; k text; condition text;
begin
  foreach t in array array['cases','case_members','case_invites','sources','accounts','chats',
    'participants','messages','embeddings','entities','entity_mentions','notes','message_edits',
    'events','relationships','hypotheses','questions','findings','watchlists','watch_alerts','briefs',
    'ingest_jobs','analysis_jobs','analysis_units','ai_cache','ai_runs','audit_log','source_records','media_files']
  loop
    k := case when t='cases' then 'id' else 'case_id' end;
    condition := case when t='case_invites' then '= ''admin''' else 'is not null' end;
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant select (%I) on public.%I to authenticated',k,t);
    execute format('create policy member_read on public.%I for select to authenticated using (casefile_private.my_role(%I) %s)',t,k,condition);
  end loop;
end $policy$;

create function casefile_private.immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Original records and audit history are immutable';
end $$;
create trigger protect_messages before update or delete on public.messages for each row execute function casefile_private.immutable();
create trigger protect_records before update or delete on public.source_records for each row execute function casefile_private.immutable();
create trigger protect_audit before update or delete on public.audit_log for each row execute function casefile_private.immutable();
create trigger protect_runs before update or delete on public.ai_runs for each row execute function casefile_private.immutable();

create function casefile_private.guard_vector() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(2190541);
  if pg_database_size(current_database()) + 1000000 >= 400000000 then
    raise exception 'Embedding capacity reached';
  end if;
  if new.kind='message_chunk' and not exists (
    select 1 from public.messages m join public.chats c using(case_id, chat_key)
    where m.case_id=new.case_id and c.semantic_enabled and m.id=any(new.message_pks)
    group by m.chat_key having count(*)=cardinality(new.message_pks)
  ) then raise exception 'Select one chat before embedding a chunk'; end if;
  if new.kind='pinned_message' and not exists (
    select 1 from public.notes where case_id=new.case_id and message_pk=any(new.message_pks) and pinned and deleted_at is null
  ) then raise exception 'Only pinned messages can be embedded'; end if;
  return new;
end $$;
create trigger vector_limit before insert or update on public.embeddings for each row execute function casefile_private.guard_vector();

-- One transaction per operation. A case row lock serializes competing role changes.
create function casefile_private.workspace(op text, p_case uuid, args jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  mail text;
  myrole text;
  target uuid;
  tgtmail text;
  wanted text := args->>'role';
  inv public.case_invites;
  c public.cases;
  obj text := 'case';
  ref text;
  detail jsonb := '{}';
  result jsonb;
begin
  select lower(email) into mail from auth.users where id=me and email_confirmed_at is not null;
  if mail is null or mail='' then raise exception 'Verify your email to continue' using errcode='42501'; end if;
  if op='list' then
    -- Invitations grant membership only to the current, verified address.
    for inv in select i.* from public.case_invites i join public.cases b on b.id=i.case_id
      where i.email=mail and i.accepted_at is null and i.revoked_at is null and i.expires_at>now()
        and b.deleted_at is null order by i.case_id for update of i
    loop
      insert into public.case_members(case_id,user_id,role,invited_by)
        values(inv.case_id,me,inv.role,inv.invited_by)
        on conflict(case_id,user_id) do update set role=excluded.role,removed_at=null,
          created_at=now(),invited_by=excluded.invited_by where case_members.removed_at is not null;
      if found then
        insert into public.audit_log(case_id,actor,action,entity,entity_id,detail)
          values(inv.case_id,me,'join','member',me::text,jsonb_build_object('role',inv.role));
      end if;
      update public.case_invites set accepted_at=now() where case_id=inv.case_id and email=mail;
    end loop;
    select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'title',b.title,'case_type',b.case_type,
      'status',b.status,'role',m.role,'created_at',b.created_at,'updated_at',b.updated_at,'deleted_at',b.deleted_at,
      'members',(select count(*) from public.case_members x where x.case_id=b.id and x.removed_at is null))
      order by b.updated_at desc,b.id),'[]'::jsonb)
    into result from public.cases b join public.case_members m on m.case_id=b.id
    where m.user_id=me and m.removed_at is null and (b.deleted_at is null or m.role='admin');
    insert into public.audit_log(case_id,actor,action,entity,entity_id)
      select (v->>'id')::uuid,me,'view','index',v->>'id' from jsonb_array_elements(result) v;
    return result;
  end if;

  if op='create' then
    insert into public.cases(title,case_type,description,created_by)
      values(trim(args->>'title'),coalesce(args->>'case_type','general'),coalesce(trim(args->>'description'),''),me)
      returning id into p_case;
    insert into public.case_members(case_id,user_id,role) values(p_case,me,'admin');
  else
    if casefile_private.my_role(p_case) is null then raise exception 'Case unavailable' using errcode='42501'; end if;
    if op in ('view','activity') then
      select * into c from public.cases where id=p_case;
    else
      select * into c from public.cases where id=p_case for update;
    end if;
    myrole := casefile_private.my_role(p_case);
    if myrole is null or (op not in ('view','activity') and myrole <> 'admin') then
      raise exception 'Access denied' using errcode='42501';
    end if;
    if c.deleted_at is not null and op<>'restore' then raise exception 'Restore this case first'; end if;
    if op='view' then
      select jsonb_build_object('case',to_jsonb(c)||jsonb_build_object('role',myrole),
        'people',coalesce((select jsonb_agg(jsonb_build_object('id',m.user_id,'role',m.role,'email',u.email,
          'created_at',m.created_at,'removed_at',m.removed_at) order by m.created_at,u.email)
          from public.case_members m join auth.users u on u.id=m.user_id
          where m.case_id=p_case and (m.removed_at is null or myrole='admin')),'[]'::jsonb),
        'invitations',coalesce((select jsonb_agg(jsonb_build_object('email',i.email,'role',i.role,
          'expires_at',i.expires_at,'revoked_at',i.revoked_at) order by i.created_at desc)
          from public.case_invites i where i.case_id=p_case and myrole='admin' and i.accepted_at is null),'[]'::jsonb))
        into result;
    elsif op='activity' then
      obj := 'audit';
      select coalesce(jsonb_agg(q order by q.id desc),'[]'::jsonb) into result from (
        select a.id,a.created_at,a.actor,u.email,a.action,a.entity,a.entity_id,a.detail
        from public.audit_log a join auth.users u on a.actor=u.id
        where a.case_id=p_case and a.id < coalesce((args->>'before')::bigint,9223372036854775807)
        order by a.id desc limit 50) q;
    elsif op='edit' then
      update public.cases set title=trim(args->>'title'),description=trim(args->>'description'),
        case_type=args->>'case_type' where id=p_case;
    elsif op='status' then
      update public.cases set status=args->>'status' where id=p_case;
      detail := jsonb_build_object('from',c.status,'to',args->>'status');
    elsif op='delete' then
      update public.cases set deleted_at=now() where id=p_case;
    elsif op='restore' and c.deleted_at is not null then
      update public.cases set deleted_at=null where id=p_case;
    elsif op in ('invite','revoke') then
      tgtmail := lower(trim(args->>'email'));
      if tgtmail is null or length(tgtmail)>320 or tgtmail !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
        or tgtmail=mail then raise exception 'Use a different valid email address'; end if;
      if op='invite' then
        if exists(select 1 from public.case_members m join auth.users u on u.id=m.user_id
          where m.case_id=p_case and m.removed_at is null and lower(u.email)=tgtmail)
          then raise exception 'Already a member. Change their role in Members.'; end if;
        insert into public.case_invites(case_id,email,role,invited_by) values(p_case,tgtmail,wanted,me)
          on conflict(case_id,email) do update set role=excluded.role,invited_by=me,created_at=now(),
          accepted_at=null,revoked_at=null,expires_at=now()+interval '7 days';
        detail := jsonb_build_object('role',wanted);
      else
        update public.case_invites set revoked_at=now() where case_id=p_case and email=tgtmail
          and revoked_at is null and accepted_at is null;
        if not found then raise exception 'Invitation is no longer pending'; end if;
      end if;
      obj := 'invitation'; ref := tgtmail;
    elsif op in ('role','remove','reinstate') then
      target := (args->>'user_id')::uuid;
      if target=me then raise exception 'You cannot change your own access'; end if;
      select lower(u.email) into tgtmail from public.case_members m join auth.users u on m.user_id=u.id
        where m.case_id=p_case and m.user_id=target and (m.removed_at is not null)=(op='reinstate');
      if not found then raise exception 'Membership changed. Refresh and try again.'; end if;
      if op='role' then
        update public.case_members set role=wanted where case_id=p_case and user_id=target;
        detail := jsonb_build_object('role',wanted);
      else
        update public.case_members set removed_at=case when op='remove' then now() else null end
          where case_id=p_case and user_id=target;
        update public.case_invites set revoked_at=now() where case_id=p_case and email=tgtmail and accepted_at is null;
      end if;
      obj := 'member'; ref := target::text; detail := detail||jsonb_build_object('email',tgtmail);
    else raise exception 'Invalid case operation'; end if;
    if op not in ('view','activity') then update public.cases set updated_at=now() where id=p_case; end if;
  end if;
  insert into public.audit_log(case_id,actor,action,entity,entity_id,detail)
    values(p_case,me,case when op='activity' then 'view' else op end,obj,coalesce(ref,p_case::text),detail);
  return coalesce(result,jsonb_build_object('id',p_case));
end $$;

create function public.case_workspace(op text,p_case uuid default null,args jsonb default '{}')
returns jsonb language sql security invoker set search_path='' as $$
  select casefile_private.workspace(op,p_case,args)
$$;
revoke all on all functions in schema casefile_private from public,anon,authenticated;
grant execute on function casefile_private.workspace(text,uuid,jsonb),casefile_private.my_role(uuid) to authenticated;
revoke all on function public.case_workspace(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.case_workspace(text,uuid,jsonb) to authenticated;
notify pgrst, 'reload schema';
