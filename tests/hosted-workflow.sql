-- Supabase SQL Editor only. Rolls the test back without email or provider calls.
do $proof$
declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); cid uuid; actor uuid;
 mixed jsonb; metrics jsonb; job jsonb; rows_json jsonb; res jsonb; expected jsonb; visible int; denied boolean:=false;
begin
 begin
  insert into auth.users(id,email,email_confirmed_at,aud,role) values
    (a,a::text||'@example.invalid',now(),'authenticated','authenticated'),
    (b,b::text||'@example.invalid',now(),'authenticated','authenticated');
  perform set_config('request.jwt.claim.sub',a::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated')::text,true);
  set local role authenticated;
  cid:=(public.case_workspace('create',null,'{"title":"Temporary workflow test"}')->>'id')::uuid;
  job:=public.case_ingest(cid,'begin',jsonb_build_object('kind','telegram_export','sha256',repeat('a',64),'size',200,'name','test.json','total',2,'chats',1,'options',jsonb_build_object('version',1)));
  perform public.case_ingest(cid,'chats',jsonb_build_object('job',job->'id','offset',0,'rows','[{"a":"local","c":"1","kind":"group","name":"Test"}]'::jsonb));
  rows_json:='[{"a":"local","c":"1","mid":"8","idx":0,"ts":"2026-01-02T00:00:00Z","body":"ledger","sender":"55"},{"a":"local","c":"1","mid":"7","idx":1,"ts":"2026-01-01T00:00:00Z","body":"prior"}]';
  perform public.case_ingest(cid,'batch',jsonb_build_object('job',job->'id','offset',0,'rows',rows_json));
  job:=public.case_ingest(cid,'batch',jsonb_build_object('job',job->'id','offset',0,'rows',rows_json));
  res:=public.case_review(cid,'find','{"q":"ledger"}');
  expected:=public.case_review(cid,'item',jsonb_build_object('ref',res#>>'{rows,0,ref}'));
  mixed:=public.case_reader(cid,'thread',jsonb_build_object('position','around','ref',res#>>'{rows,0,ref}'));
  metrics:=public.case_reader(cid,'analysis',jsonb_build_object('ref',res#>>'{rows,0,ref}'));
  if mixed#>>'{rows,0,mid}' is distinct from '7' or mixed#>>'{rows,1,mid}' is distinct from '8' or metrics->>'total' is distinct from '2'
    then raise exception 'Timeline or metrics failed';end if;
  perform public.case_assist(cid,'feed');
  perform public.case_desk(cid,'save',jsonb_build_object('kind','question','title','Which source?', 'refs',jsonb_build_array(res#>>'{rows,0,ref}')));
  if public.case_desk(cid,'packet')->>'count' is distinct from '3' then raise exception 'Unified retrieval failed';end if;
  if job->>'added'<>'2' or res->>'count'<>'1' or expected#>>'{context,0,mid}'<>'7' or expected#>>'{item,mid}'<>'8'
    then raise exception 'Source test failed';end if;
  perform set_config('request.jwt.claim.sub',b::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'role','authenticated')::text,true);
  select count(*) into visible from public.messages where case_id=cid;
  if exists(select 1 from public.case_entries where case_id=cid) then raise exception 'Entry visibility failed';end if;
  begin perform public.case_desk(cid,'packet');exception when insufficient_privilege then denied:=true;end;
  if not denied then raise exception 'Case scope permission failed';end if;
  denied:=false;
  begin perform public.case_review(cid,'find','{}');exception when insufficient_privilege then denied:=true;end;
  if not denied then raise exception 'Evidence permission failed';end if;
  denied:=false;
  begin perform public.case_reader(cid,'thread',jsonb_build_object('position','around','ref',res#>>'{rows,0,ref}'));exception when insufficient_privilege then denied:=true;end;
  if visible<>0 or not denied or has_function_privilege('authenticated','public.case_dispatch(uuid,uuid,text,jsonb)','execute')
    then raise exception 'Isolation failed';end if;
  raise sqlstate 'P9901' using message='rollback proof';
 exception when sqlstate 'P9901' then null;end;
 if exists(select 1 from public.cases where id=cid) or exists(select 1 from auth.users where id in(a,b))
  then raise exception 'Cleanup failed';end if;
 perform set_config('casefile.workflow',jsonb_build_object('added',job->'added','matches',res->'count','jump',expected#>'{item,mid}',
  'prior',expected#>'{context,0,mid}','outsider_rows',visible,'thread_denied',denied,'thread_messages',metrics->'total','rolled_back',true)::text,true);
end $proof$;
select current_setting('casefile.workflow')::jsonb;
