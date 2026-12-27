-- One Vault secret per investigator and provider. Existing OpenAI connections keep their secret IDs.
alter table casefile_private.ai_provider_keys
 drop constraint ai_provider_keys_pkey,add primary key(user_id,provider),
 add column active boolean not null default true,
 add column input_rate numeric(12,6),add column output_rate numeric(12,6);
update casefile_private.ai_provider_keys set base_url='https://api.openai.com/v1/chat/completions' where provider='openai';
create unique index one_active_connection on casefile_private.ai_provider_keys(user_id) where active;
-- A provider that omits usage or price data must not produce a fabricated zero.
alter table public.ai_runs alter column cost_usd_est drop not null,alter column tokens_in drop not null,alter column tokens_out drop not null;
alter table public.analysis_units alter column cost_usd_est drop not null,alter column tokens_in drop not null,alter column tokens_out drop not null;
create or replace function casefile_private.assist(cid uuid,op text,p jsonb) returns jsonb
language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare
 me uuid:=casefile_private.access(cid,op not in ('feed','audit','board'));
 j public.analysis_jobs; profile casefile_private.ai_provider_keys; result jsonb;
 question text:=trim(p->>'question'); task text:=coalesce(p->>'task','question');
 context_data jsonb; input jsonb; digest text; v text:='casefile.2';
 refs jsonb; selection jsonb; prior jsonb; origin public.ai_runs; cached public.ai_cache; key_id uuid;
begin
 select * into profile from casefile_private.ai_provider_keys where user_id=me and active;
 if op='board' then
  select coalesce(jsonb_agg(x order by x.created_at desc),'[]') into result from (
    select id,created_at,title,statement as body,supporting as refs,status,'hypothesis' kind from public.hypotheses
     where case_id=cid and deleted_at is null
    union all
    select id,created_at,title,body,citations,'saved','brief' from public.briefs where case_id=cid and deleted_at is null
    order by created_at desc limit 100)x;
 elsif op='publish' then
  select * into strict origin from public.ai_runs r where r.case_id=cid and r.id=(p->>'id')::uuid and r.actor=me;
  select * into strict j from public.analysis_jobs where case_id=cid and run_id=origin.id;
  if p->>'as'='brief' then
   insert into public.briefs(id,case_id,title,body,citations,model,created_by)
    values(origin.id,cid,left(j.params->>'question',160),origin.result->>'answer',origin.result->'citations',origin.model,me)
    on conflict(id) do nothing;
  else
   insert into public.hypotheses(id,case_id,title,statement,supporting,origin,created_by)
    values(origin.id,cid,left(j.params->>'question',160),origin.result->>'answer',origin.result->'citations','ai',me)
    on conflict(id) do nothing;
  end if;
  result:=jsonb_build_object('id',origin.id,'kind',p->>'as');
 elsif op='decide' then
  update public.hypotheses set status=p->>'status',updated_at=now()
    where case_id=cid and id=(p->>'id')::uuid and deleted_at is null and status=p->>'previous';
  if not found then raise exception 'Refresh before changing this hypothesis';end if;
  result:=jsonb_build_object('id',p->>'id','from',p->>'previous','to',p->>'status');
 elsif op='feed' then
  -- A browser crash cannot leave a running lease stuck forever. Never auto-rebill uncertain calls.
  with expired as (
    update public.analysis_jobs a set status='failed',error='Worker timed out. Check provider usage before retrying.',updated_at=now()
    where a.case_id=cid and a.created_by=me and a.status='running' and a.updated_at<now()-interval '160 seconds'
    returning a.id
  ) update public.analysis_units set status='failed',error='Worker timeout' where job_id in (select id from expired);
  select jsonb_build_object('provider',profile.provider,'endpoint',profile.base_url,
    'connections',coalesce((select jsonb_agg(jsonb_build_object('provider',k.provider,'model',k.model,
      'last4',k.key_last4,'input',k.input_rate,'output',k.output_rate,'endpoint',k.base_url,'active',k.active) order by k.provider)
      from casefile_private.ai_provider_keys k where k.user_id=me),'[]'),'last4',profile.key_last4,'model',profile.model,
    'pending',(select count(*) from public.analysis_jobs where case_id=cid and created_by=me and status in ('queued','running','paused')),
    'next',(select id from public.analysis_jobs where case_id=cid and created_by=me and status='queued'
      and not exists(select 1 from public.analysis_jobs where case_id=cid and created_by=me and status='running')
      order by created_at limit 1),
    'jobs',coalesce((select jsonb_agg(x order by x.created_at) from (
     select a.id,a.kind,a.status,a.created_at,a.error,a.params->>'question' question,a.params->>'model' model,
      coalesce(a.params->>'provider','openai') provider,a.params->'refs' refs,a.run_id,r.result,r.tokens_in,r.tokens_out,r.cost_usd_est from public.analysis_jobs a
      left join public.ai_runs r on r.id=a.run_id and r.case_id=a.case_id and r.actor=me
      where a.case_id=cid and a.created_by=me order by a.created_at desc limit 30 offset greatest(0,(p->>'offset')::int)) x),'[]')) into result;
 elsif op='audit' then
  select to_jsonb(r) into result from public.ai_runs r where case_id=cid and actor=me and id=(p->>'id')::uuid;
  if result is null then raise exception 'Answer unavailable'; end if;
 elsif op='enqueue' then
  if question is null or length(question) not between 1 and 4000 then raise exception 'Write a question first';end if;
  if profile.user_id is null then raise exception 'Connect a model first';end if;
  if (coalesce(p->>'provider','openai'),coalesce(p->>'model',profile.model),coalesce(p->>'endpoint',profile.base_url))
     is distinct from (profile.provider,profile.model,profile.base_url)
    then raise exception 'Model settings changed. Refresh and confirm the provider before sending.';end if;
  if task not in ('question','brief','patterns','missing_data','entity_extraction','hypotheses','chat_summaries','psychology')
    then raise exception 'Unknown task';end if;
  if p->>'parent' is not null then
    select jsonb_build_object('question',a.params->>'question','answer',left(r.result->>'answer',3000),'clarification',r.result->>'followup') into prior
      from public.analysis_jobs a join public.ai_runs r on r.id=a.run_id and r.case_id=a.case_id
      where a.case_id=cid and a.id=(p->>'parent')::uuid and a.created_by=me;
    if prior is null then raise exception 'Follow-up unavailable';end if;
  end if;
  if p ? 'workspace' and ((p ? 'refs') or jsonb_typeof(p->'workspace')<>'object' or (p->'workspace') ? 'refs'
    or length((p->'workspace')::text)>3000) then raise exception 'Invalid workspace scope';end if;
  if p ? 'workspace' or p ? 'refs' then
    if p ? 'refs' and (jsonb_typeof(p->'refs')<>'array' or jsonb_array_length(p->'refs') not between 1 and 32) then raise exception 'Choose distinct records';end if;
    selection:=casefile_private.collect(cid,case when p ? 'refs' then jsonb_build_object('refs',p->'refs') else p->'workspace' end,'packet');
    if p ? 'refs' and p ? 'preview' and (p->'preview') is distinct from (selection->'rows') then
     raise exception 'A selected record changed. Refresh the selection before sending.';end if;
    if p ? 'workspace' and ((p->'preview') is distinct from (selection->'rows') or
     (p->'coverage') is distinct from (selection-'rows')) then
     raise exception 'The case changed. Refresh the selection and review the evidence again.';end if;
    context_data:=selection->'rows';
    if jsonb_array_length(context_data)=0 then raise exception 'No evidence matches this scope';end if;
    refs:=jsonb_path_query_array(context_data,'$[*].ref');
  else
  if coalesce(p->>'ref','')<>'' then
    selection:=casefile_private.review(cid,'item',jsonb_build_object('ref',upper(trim(p->>'ref'))));
    refs:=jsonb_path_query_array(selection,'$.context[*].ref');
  else
    selection:=casefile_private.review(cid,'find',jsonb_build_object('q',p->>'q','pins',p->'pins','sort','recent'));
    select jsonb_agg(x.obj->'ref' order by x.ord) into refs from jsonb_array_elements(selection->'rows') with ordinality x(obj,ord) where x.ord<=16;
  end if;
  -- The text, reviews and scope are frozen at enqueue. No client-supplied evidence.
  select jsonb_agg(jsonb_build_object('ref',e.ref,'source',e.name,'original_id',e.mid,'index',e.idx,
   'investigator_alias',(select u.display_name from public.participants u where u.case_id=cid and
      u.sender_key=encode(sha256(convert_to(jsonb_build_array(e.chat_key,e.sender)::text,'utf8')),'hex')),
   'sender',coalesce(e.display,e.sender),'sender_id',e.sender,'account',e.account,'time_utc',e.ts,
   'text',left(e.body,1600),'truncated',length(e.body)>1600,'file',e.filename,'category',e.category,
   'review',rv.content) order by e.ts,e.idx,e.id,e.folder)
   into context_data from jsonb_array_elements_text(refs) k(ref)
   join casefile_private.evidence e on e.ref=k.ref and e.id=substr(k.ref,2)::bigint and e.case_id=cid
   left join lateral (select jsonb_build_object('label',label,'note',left(note,1200),'verdict',verdict) content
    from public.evidence_reviews where case_id=cid and ref=e.ref order by id desc limit 1)rv on true
   where e.status='active';
  if context_data is null then raise exception 'No matching evidence. Choose a different scope, pin a record or import a source.';end if;
  if p ? 'refs' and jsonb_array_length(context_data)<>jsonb_array_length(refs) then
    raise exception 'A selected record is unavailable. Review your selection.';end if;
  end if;
  input:=jsonb_build_object('provider',profile.provider,'endpoint',profile.base_url,'model',profile.model,'version',v,'task',task,'question',question,'followup',prior,'evidence',context_data);
  if p ? 'workspace' then
    input:=input||jsonb_build_object('coverage',selection-'rows','filters',(p->'workspace')-'refs');
  end if;
  digest:=encode(sha256(convert_to(input::text,'utf8')),'hex');
  perform pg_advisory_xact_lock(hashtextextended(cid::text||digest,2));
  select * into j from public.analysis_jobs where case_id=cid and created_by=me and params->>'hash'=digest and status in ('queued','paused','running','done');
  if found then result:=jsonb_build_object('id',j.id,'status',j.status,'repeat',true);
  else
   select * into cached from public.ai_cache where case_id=cid and input_hash=digest and model=profile.model and provider=profile.provider and prompt_version=v;
   insert into public.analysis_jobs(case_id,created_by,params,kind,units_total)
    values(cid,me,input||jsonb_build_object('rates',jsonb_build_array(profile.input_rate,profile.output_rate),'hash',digest,'refs',refs),task,1) returning * into j;
   insert into public.analysis_units(case_id,job_id,ordinal,input_hash) values(cid,j.id,0,digest);
   if cached.id is not null then
    insert into public.ai_runs(case_id,actor,action,model,cited_pks,request_payload,result,provider,prompt_version,input_hash)
     values(cid,me,'cached',profile.model,array(select substr(x,2)::bigint from jsonb_array_elements_text(cached.result->'citations') x where x like 'M%'),
       jsonb_build_object('cached',true,'input',input),cached.result,profile.provider,v,digest) returning id into key_id;
    update public.analysis_jobs set status='done',units_done=1,run_id=key_id where id=j.id returning * into j;
    update public.analysis_units set status='skipped_cached',result_ref=cached.id where job_id=j.id;
   end if;
   result:=jsonb_build_object('id',j.id,'status',j.status);
  end if;
 elsif op in ('pause','cancel','resume') then
  update public.analysis_jobs set status=case op when 'pause' then 'paused' when 'cancel' then 'cancelled' else 'queued' end,updated_at=now()
   where case_id=cid and created_by=me and id=(p->>'id')::uuid and status in ('queued','paused') returning * into j;
  if not found then raise exception 'Only pending work can be paused or cancelled.';end if;
  result:=jsonb_build_object('status',j.status);
 else raise exception 'Unknown action';end if;
 insert into public.audit_log(case_id,actor,action,entity,entity_id,detail)
 values(cid,me,'assistant_'||op,'analysis',coalesce(result->>'id',p->>'id',cid::text),
 case when op in ('decide','publish') then result else '{}' end);
 return result;
end $$;

create or replace function casefile_private.dispatch(me uuid,cid uuid,op text,p jsonb) returns jsonb
language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare
 j public.analysis_jobs; profile casefile_private.ai_provider_keys; vault_id uuid; answer_id uuid; cache_id uuid;
 vendor text:=coalesce(p->>'provider','openai');
 endpoint text:=coalesce(p->>'endpoint','https://api.openai.com/v1/chat/completions');
 ir numeric:=(p->>'input_rate')::numeric; orate numeric:=(p->>'output_rate')::numeric;
 output jsonb:=p->'output'; secret text; refs jsonb; cited bigint[]; used bigint[]; response jsonb;
begin
 if not exists(select 1 from public.case_members m join public.cases c on c.id=m.case_id join auth.users u on u.id=m.user_id
  where m.case_id=cid and m.user_id=me and u.email_confirmed_at is not null and m.removed_at is null and
   m.role in ('admin','investigator') and c.status='open' and c.deleted_at is null)
  then raise exception 'Access denied' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended(me::text,101));
 if op in ('key','disconnect') then
  if vendor not in ('openai','gemini','deepseek','kimi','muse','openrouter','compatible') then raise exception 'Invalid provider';end if;
  select * into profile from casefile_private.ai_provider_keys where user_id=me and provider=vendor for update;
 end if;
 if op='key' then
  if not coalesce(length(p->>'model') between 1 and 150 and length(endpoint) between 10 and 300 and endpoint like 'https://%',false)
    or (ir is null)<>(orate is null) or ir not between 0 and 10000 or orate not between 0 and 10000
    then raise exception 'Invalid model settings';end if;
  if profile.user_id is null or profile.base_url<>endpoint then
   if not coalesce(length(p->>'key') between 8 and 1024,false) then raise exception 'New key required';end if;
  end if;
  if profile.user_id is null then select vault.create_secret(p->>'key') into vault_id;
  else
   vault_id:=profile.key_ciphertext::uuid;
   if p->>'key' is not null then
    if length(p->>'key') not between 8 and 1024 then raise exception 'Invalid key';end if;
    perform vault.update_secret(vault_id,p->>'key');
   end if;
  end if;
  update casefile_private.ai_provider_keys set active=false where user_id=me and active;
  insert into casefile_private.ai_provider_keys(user_id,provider,base_url,model,key_ciphertext,key_iv,key_last4,active,input_rate,output_rate)
    values(me,vendor,endpoint,p->>'model',vault_id::text,'vault',coalesce(right(p->>'key',4),profile.key_last4),true,ir,orate)
    on conflict(user_id,provider) do update set model=excluded.model,key_last4=excluded.key_last4,base_url=excluded.base_url,
     input_rate=ir,output_rate=orate,active=true,updated_at=now();
  response:=jsonb_build_object('last4',coalesce(right(p->>'key',4),profile.key_last4));
 elsif op='disconnect' then
  if profile.user_id is not null then
   perform vault.update_secret(profile.key_ciphertext::uuid,gen_random_uuid()::text);
   delete from casefile_private.ai_provider_keys where user_id=me and provider=vendor;
  end if;
  update public.analysis_jobs set status='cancelled' where created_by=me and status in ('queued','paused')
    and coalesce(params->>'provider','openai')=vendor;
  response:='{}';
 else
  select * into strict j from public.analysis_jobs where case_id=cid and created_by=me and id=(p->>'id')::uuid for update;
  if op='claim' then
   if j.status<>'queued' or exists(select 1 from public.analysis_jobs where created_by=me and case_id=cid and status='running') then return '{}'::jsonb;end if;
   vendor:=coalesce(j.params->>'provider','openai');
   select * into profile from casefile_private.ai_provider_keys where user_id=me and provider=vendor for update;
   if profile.user_id is null or profile.base_url<>coalesce(j.params->>'endpoint','https://api.openai.com/v1/chat/completions') then
     update public.analysis_jobs set status='failed',error='Provider disconnected or endpoint changed' where id=j.id;
     update public.analysis_units set status='failed',error='Connection changed' where job_id=j.id;
     return '{}'::jsonb;
   end if;
   select decrypted_secret into strict secret from vault.decrypted_secrets where id=profile.key_ciphertext::uuid;
   update public.analysis_jobs set status='running',updated_at=now() where id=j.id;
   update public.analysis_units set status='running',attempts=attempts+1,lease_until=now()+interval '150 seconds' where job_id=j.id;
   response:=jsonb_build_object('key',secret,'rates',j.params->'rates','input',j.params-'hash'-'refs'-'rates');
  elsif j.status<>'running' then raise exception 'Job unavailable';
  elsif op='fail' then
   update public.analysis_jobs set status='failed',error=case p->>'code' when 'endpoint' then 'Model endpoint changed. Save the connection again.'
    when 'format' then 'The model did not return the requested JSON. Check model compatibility.'
    when '400' then 'Provider rejected the model or request format'
    when '404' then 'Model or provider endpoint not found'
    when '401' then 'Provider rejected key'
    when '429' then 'Provider rate or balance limit' when 'citation' then 'Provider returned unsupported citations'
    else 'Provider request failed. Check usage before retrying.' end,updated_at=now() where id=j.id;
   update public.analysis_units set status='failed',error='Request failed',lease_until=null where job_id=j.id;
   response:='{}';
  elsif op='finish' then
   refs:=output->'citations';
   if not coalesce(jsonb_typeof(refs)='array' and jsonb_array_length(refs)>0 and refs<@(j.params->'refs')
      and length(output->>'answer')>0,false) then raise exception 'Unsupported citation';end if;
   cited:=array(select substr(x,2)::bigint from jsonb_array_elements_text(refs)x where x like 'M%');
   used:=array(select substr(x,2)::bigint from jsonb_array_elements_text(j.params->'refs')x where x like 'M%');
   insert into public.ai_cache(case_id,input_hash,prompt_version,model,result,provider)
     values(cid,j.params->>'hash',j.params->>'version',j.params->>'model',output,coalesce(j.params->>'provider','openai'))
     on conflict(case_id,input_hash,prompt_version,model,provider) do nothing returning id into cache_id;
   if cache_id is null then select id into cache_id from public.ai_cache where case_id=cid and input_hash=j.params->>'hash' limit 1;end if;
   insert into public.ai_runs(case_id,actor,action,model,cited_pks,request_payload,retrieved_pks,result,provider,prompt_version,input_hash,tokens_in,tokens_out,cost_usd_est)
    values(cid,me,j.kind,j.params->>'model',cited,p->'payload',used,output,coalesce(j.params->>'provider','openai'),j.params->>'version',j.params->>'hash',
      (p->>'tokens_in')::int,(p->>'tokens_out')::int,(p->>'cost')::numeric) returning id into answer_id;
   update public.analysis_units set status='done',result_ref=cache_id,tokens_in=(p->>'tokens_in')::int,tokens_out=(p->>'tokens_out')::int,
    cost_usd_est=(p->>'cost')::numeric,lease_until=null where job_id=j.id;
   update public.analysis_jobs set status='done',units_done=1,run_id=answer_id,updated_at=now() where id=j.id;
   response:=jsonb_build_object('id',answer_id);
  else raise exception 'Unknown action';end if;
 end if;
 insert into public.audit_log(case_id,actor,action,entity,entity_id)values(cid,me,'model_'||op,'analysis',coalesce(j.id::text,cid::text));
 return response;
end $$;
