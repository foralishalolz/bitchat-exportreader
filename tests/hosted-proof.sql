-- Run as postgres in Supabase SQL Editor. The inner transaction always rolls back.
-- Temporary identities contain no credentials and never send email.
do $test$
declare
  a uuid:=gen_random_uuid();
  b uuid:=gen_random_uuid();
  x uuid;
  owner_counts int[];
  other_counts int[];
  visible jsonb;
  blocked boolean:=false;
begin
  begin
    insert into auth.users (id,email,email_confirmed_at,aud,role) values
      (a,a::text||'@example.invalid',now(),'authenticated','authenticated'),
      (b,b::text||'@example.invalid',now(),'authenticated','authenticated');
    perform set_config('request.jwt.claim.sub',a::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated')::text,true);
    set local role authenticated;
    x:=(public.case_workspace('create',null,'{"title":"RLS proof"}')->>'id')::uuid;
    select array[(select count(*) from public.cases where id=x),
      (select count(*) from public.case_members where case_id=x),
      (select count(*) from public.audit_log where case_id=x)] into owner_counts;
    perform set_config('request.jwt.claim.sub',b::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'role','authenticated')::text,true);
    select array[(select count(*) from public.cases where id=x),
      (select count(*) from public.case_members where case_id=x),
      (select count(*) from public.audit_log where case_id=x)] into other_counts;
    visible:=public.case_workspace('list');
    begin
      perform public.case_workspace('view',x);
    exception when insufficient_privilege then blocked:=true; end;
    if owner_counts<>array[1,1,1] or other_counts<>array[0,0,0] or visible<>'[]'::jsonb or not blocked then
      raise exception 'Case isolation test failed';
    end if;
    raise sqlstate 'P9901' using message='Roll back test rows';
  exception when sqlstate 'P9901' then null; end;
  if exists(select 1 from auth.users where id in (a,b)) or exists(select 1 from public.cases where id=x)
    then raise exception 'Test cleanup failed'; end if;
  perform set_config('casefile.proof',jsonb_build_object('owner_cases_members_audit',owner_counts,
    'outsider_cases_members_audit',other_counts,'outsider_list',visible,'detail_denied',blocked,
    'rolled_back',true)::text,true);
end $test$;
select current_setting('casefile.proof')::jsonb as proof;
