-- Minimal stand-in for the parts of Supabase the migrations rely on, so they run unchanged in tests.
create role anon nologin;
create role authenticated nologin;

create schema if not exists auth;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, aud text, role text);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;

create schema if not exists storage;
create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint);
create table storage.objects (
  metadata jsonb,
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text not null,
  owner uuid
);
alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[]
language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1]
$$;
grant usage on schema storage, auth to anon, authenticated;
grant select, insert, update, delete on storage.objects, storage.buckets to authenticated;

-- Isolated emulation of Vault's SQL interface. No credential is used in tests.
create role service_role nologin;
create schema vault;
create table vault.test_store(id uuid default gen_random_uuid() primary key,decrypted_secret text not null);
create view vault.decrypted_secrets as select * from vault.test_store;
create function vault.create_secret(value text) returns uuid language sql as $$
 insert into vault.test_store(decrypted_secret) values(value) returning id
$$;
create function vault.update_secret(secret_id uuid,value text) returns void language sql as $$
 update vault.test_store set decrypted_secret=value where id=secret_id
$$;
