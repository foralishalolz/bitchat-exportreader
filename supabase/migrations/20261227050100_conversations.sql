-- Extend existing ingestion and analysis without modifying historical messages or jobs.
alter table public.sources drop constraint sources_kind_check,
 add constraint sources_kind_check check(kind in ('telegram_export','whatsapp_export','instagram_export','screenshot','pdf','document','call_log','csv','json','other'));

create or replace function casefile_private.ingest(cid uuid,op text,p jsonb) returns jsonb
language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare
 actor_id uuid:=casefile_private.access(cid,op<>'list');
 j public.ingest_jobs; src public.sources; result jsonb; prefix text;
 n int; at_row int; amount int; rows_json jsonb:=p->'rows';
begin
 if op='list' then
  select jsonb_build_object('accounts',(select count(*) from public.accounts where case_id=cid),
   'chats',count(*),'messages',coalesce(sum(message_count),0),
   'records',(select count(*) from public.source_records where case_id=cid),
   'jobs',coalesce((select jsonb_agg(x order by x.updated_at desc) from
     (select i.*,s.sha256,s.kind,s.name,s.byte_size from public.ingest_jobs i join public.sources s
     on (i.case_id,i.source_id)=(s.case_id,s.id) where i.case_id=cid
     order by i.status='done',i.updated_at desc limit 100)x),'[]')) into result from public.chats where case_id=cid;
  insert into public.audit_log(case_id,actor,action,entity,entity_id) values(cid,actor_id,'imports','case',cid::text);
  return result;
 end if;
 if op='begin' then
  if not coalesce(p->>'kind' in ('telegram_export','whatsapp_export','instagram_export','document','csv','json')
    and p->>'sha256' ~ '^[a-f0-9]{64}$' and length(p->>'name') between 1 and 500
    and (p->>'size')::int between 1 and 50000000 and (p->>'total')::int between 0 and 2000000
    and (p->>'chats')::int between 0 and 100000 and p->'options'->>'version'='1'
    and length((p->'options')::text)<1000 and ((p->>'kind' like '%export')=((p->>'chats')::int>0)),false)
    then raise exception 'Invalid export. Split files over 50 MB.'; end if;
  insert into public.sources(case_id,name,kind,sha256,byte_size,created_by)
    values(cid,p->>'name',p->>'kind',p->>'sha256',(p->>'size')::int,actor_id) on conflict(case_id,sha256) do nothing;
  select * into strict src from public.sources where case_id=cid and sha256=p->>'sha256' and deleted_at is null;
  insert into public.ingest_jobs(case_id,source_id,status,total,chats,cursor,created_by)
   values(cid,src.id,'running',(p->>'total')::int,(p->>'chats')::int,p->'options',actor_id) on conflict(case_id,source_id) do nothing;
  select * into strict j from public.ingest_jobs where case_id=cid and source_id=src.id for update;
  if j.status<>'done' and (j.total<>(p->>'total')::int or j.chats<>(p->>'chats')::int or j.cursor<>p->'options' or src.kind<>p->>'kind')
    then raise exception 'Resume using the settings from the original import'; end if;
 else
  select * into strict j from public.ingest_jobs where case_id=cid and id=(p->>'job')::uuid for update;
  select * into strict src from public.sources where case_id=cid and id=j.source_id and deleted_at is null;
  if j.status='done' then return to_jsonb(j); end if;
  if op in ('pause','cancel','resume','fail') then
   if op='resume' and p->>'sha256' is distinct from src.sha256 then raise exception 'Wrong file';end if;
   if op='fail' and j.status<>'running' then return to_jsonb(j);end if;
   j.status:=case op when 'resume' then 'running' when 'pause' then 'paused' when 'cancel' then 'cancelled' else 'failed' end;
   j.error:=case when op='fail' then 'Batch interrupted. Resume from checkpoint.' end;
  elsif op in ('chats','batch') then
   n:=jsonb_array_length(rows_json);at_row:=(p->>'offset')::int;
   if n is null or n not between 1 and 2000 or at_row is null or at_row<0 or octet_length(rows_json::text)>2800000
     then raise exception 'Invalid batch';end if;
   if j.status<>'running' or at_row<(case when op='chats' then j.registered else j.done end) then return to_jsonb(j);end if;
   if pg_database_size(current_database())>=450000000 then raise exception 'Import stopped at the database safety limit of 450 MB.';end if;
   prefix:=case src.kind when 'telegram_export' then 'tg:' when 'instagram_export' then 'ig:' else 'wa:' end;
   if j.chats>0 and exists(select from jsonb_to_recordset(rows_json) x(a text,c text) where
     x.a is null or x.c is null or length(x.a) not between 1 and 100 or length(x.c) not between 1 and 140 or strpos(x.a,':')>0)
     then raise exception 'Invalid account or chat ID';end if;
   if op='chats' then
    if at_row<>j.registered or at_row+n>j.chats then raise exception 'Invalid chat checkpoint';end if;
    insert into public.accounts(case_id,source_id,external_key,label)
     select distinct cid,src.id,prefix||a,a from jsonb_to_recordset(rows_json)x(a text)
     on conflict(case_id,external_key) do nothing;
    insert into public.chats(case_id,account_id,source_id,account_key,chat_key,chat_id,type,name)
     select cid,b.id,src.id,b.external_key,b.external_key||':'||x.c,x.c,x.kind,x.name
     from jsonb_to_recordset(rows_json)x(a text,c text,kind text,name text)
     join public.accounts b on b.case_id=cid and b.external_key=prefix||x.a on conflict(case_id,chat_key) do nothing;
    j.registered:=j.registered+n;
   else
    if j.registered<>j.chats or at_row<>j.done or at_row+n>j.total then raise exception 'Invalid batch checkpoint';end if;
    if j.chats=0 then
     insert into public.source_records(case_id,source_id,source_index,payload,content_hash)
     select cid,src.id,at_row+ord-1,obj,encode(sha256(convert_to(obj::text,'utf8')),'hex')
     from jsonb_array_elements(rows_json) with ordinality r(obj,ord);
     amount:=n;
    else
     with ins as (
      insert into public.messages(case_id,chat_key,account_key,chat_id,message_id,sender_id,ts,text,media_type,file_name,
        source_index,content_hash,source_id,provenance,views,order_certain)
      select cid,prefix||a||':'||c,prefix||a,c,mid,sender,ts,body,media,filename,idx,
       encode(sha256(convert_to(jsonb_build_array(extract(epoch from ts),sender,body,media,filename)::text,'utf8')),'hex'),
       src.id,jsonb_strip_nulls(jsonb_build_object('name',display,'part',part,'part_index',part_index,'original_text',original_text,'original_name',original_name)),views,coalesce(certain,true)
       from jsonb_to_recordset(rows_json)x(a text,c text,mid bigint,sender text,ts timestamptz,body text,media text,
         filename text,part text,part_index int,original_text text,original_name text,idx int,display text,views int,certain boolean)
       on conflict(case_id,account_key,chat_id,message_id,content_hash) do nothing returning chat_key,ts
     ), sums as (select chat_key,count(*) qty,min(ts) f,max(ts) l from ins group by chat_key),
     edits as (update public.chats c set message_count=c.message_count+s.qty,first_ts=least(c.first_ts,s.f),
       last_ts=greatest(c.last_ts,s.l),updated_at=now() from sums s where c.case_id=cid and c.chat_key=s.chat_key returning s.qty)
     select coalesce(sum(qty),0) into amount from edits;
    end if;
    j.done:=j.done+n;j.added:=j.added+amount;
   end if;
   if j.registered=j.chats and j.done=j.total then j.status:='done';end if;
  else raise exception 'Unknown import action';end if;
  update public.ingest_jobs set status=j.status,error=j.error,done=j.done,registered=j.registered,added=j.added,
    updated_at=clock_timestamp() where id=j.id returning * into j;
  update public.sources set status=case j.status when 'done' then 'parsed' when 'failed' then 'failed' else 'partial' end where id=src.id;
 end if;
 insert into public.audit_log(case_id,actor,action,entity,entity_id,detail)values(cid,actor_id,'import_'||op,'job',j.id::text,
   jsonb_build_object('source',src.id,'offset',at_row,'rows',n,'added',amount,'status',j.status));
 return to_jsonb(j);
end $$;

create or replace function casefile_private.assist(cid uuid,op text,p jsonb) returns jsonb
language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare
 me uuid:=casefile_private.access(cid,op not in ('feed','audit','board'));
 j public.analysis_jobs; profile casefile_private.ai_provider_keys; result jsonb;
 question text:=trim(p->>'question'); task text:=coalesce(p->>'task','question');
 context_data jsonb; input jsonb; digest text; v text:='casefile.1';
 refs jsonb; selection jsonb; prior jsonb; origin public.ai_runs; cached public.ai_cache; key_id uuid;
begin
 select * into profile from casefile_private.ai_provider_keys where user_id=me;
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
  select jsonb_build_object('last4',profile.key_last4,'model',profile.model,
    'pending',(select count(*) from public.analysis_jobs where case_id=cid and created_by=me and status in ('queued','running','paused')),
    'next',(select id from public.analysis_jobs where case_id=cid and created_by=me and status='queued'
      and not exists(select 1 from public.analysis_jobs where case_id=cid and created_by=me and status='running')
      order by created_at limit 1),
    'jobs',coalesce((select jsonb_agg(x order by x.created_at) from (
     select a.id,a.kind,a.status,a.created_at,a.error,a.params->>'question' question,a.params->>'model' model,
      a.params->'refs' refs,a.run_id,r.result,r.tokens_in,r.tokens_out,r.cost_usd_est from public.analysis_jobs a
      left join public.ai_runs r on r.id=a.run_id and r.case_id=a.case_id and r.actor=me
      where a.case_id=cid and a.created_by=me order by a.created_at desc limit 30 offset greatest(0,(p->>'offset')::int)) x),'[]')) into result;
 elsif op='audit' then
  select to_jsonb(r) into result from public.ai_runs r where case_id=cid and actor=me and id=(p->>'id')::uuid;
  if result is null then raise exception 'Answer unavailable'; end if;
 elsif op='enqueue' then
  if question is null or length(question) not between 1 and 4000 then raise exception 'Write a question first';end if;
  if profile.user_id is null then raise exception 'Connect a model first';end if;
  if task not in ('question','brief','patterns','missing_data','entity_extraction','hypotheses','chat_summaries','psychology')
    then raise exception 'Unknown task';end if;
  if p->>'parent' is not null then
    select jsonb_build_object('question',a.params->>'question','answer',left(r.result->>'answer',3000),'clarification',r.result->>'followup') into prior
      from public.analysis_jobs a join public.ai_runs r on r.id=a.run_id and r.case_id=a.case_id
      where a.case_id=cid and a.id=(p->>'parent')::uuid and a.created_by=me;
    if prior is null then raise exception 'Follow-up unavailable';end if;
  end if;
  if p ? 'refs' then
    refs:=p->'refs';
    if jsonb_typeof(refs)<>'array' then raise exception 'Choose records to compare';end if;
    if jsonb_array_length(refs) not between 1 and 16 or exists(select from jsonb_array_elements_text(refs) selected_ref
      where selected_ref is null or selected_ref !~ '^[MD][0-9]{1,18}$') or (select count(distinct selected_ref) from jsonb_array_elements_text(refs) selected_ref)<>jsonb_array_length(refs)
      then raise exception 'Choose 1 to 16 distinct evidence references';end if;
  elsif coalesce(p->>'ref','')<>'' then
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
  input:=jsonb_build_object('model',profile.model,'version',v,'task',task,'question',question,'followup',prior,'evidence',context_data);
  digest:=encode(sha256(convert_to(input::text,'utf8')),'hex');
  perform pg_advisory_xact_lock(hashtextextended(cid::text||digest,2));
  select * into j from public.analysis_jobs where case_id=cid and created_by=me and params->>'hash'=digest and status in ('queued','paused','running','done');
  if found then result:=jsonb_build_object('id',j.id,'status',j.status,'repeat',true);
  else
   select * into cached from public.ai_cache where case_id=cid and input_hash=digest and model=profile.model and provider='openai' and prompt_version=v;
   insert into public.analysis_jobs(case_id,created_by,params,kind,units_total)
    values(cid,me,input||jsonb_build_object('hash',digest,'refs',refs),task,1) returning * into j;
   insert into public.analysis_units(case_id,job_id,ordinal,input_hash) values(cid,j.id,0,digest);
   if cached.id is not null then
    insert into public.ai_runs(case_id,actor,action,model,cited_pks,request_payload,result,provider,prompt_version,input_hash)
     values(cid,me,'cached',profile.model,array(select substr(x,2)::bigint from jsonb_array_elements_text(cached.result->'citations') x where x like 'M%'),
       jsonb_build_object('cached',true,'input',input),cached.result,'openai',v,digest) returning id into key_id;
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


-- Cursor paging over one chat or a non-destructive union. All lookups are case scoped.
create function casefile_private.reader(cid uuid,op text,p jsonb) returns jsonb
language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare
 me uuid:=casefile_private.access(cid,op='alias');
 target text:=p->>'ref'; pos text:=coalesce(p->>'position','last');
 q text:=left(trim(coalesce(p->>'q','')),240); who text:=p->>'sender'; bucket text:=coalesce(p->>'kind','');
 skip int:=greatest(0,coalesce((p->>'offset')::int,0));
 a public.messages; folders uuid[]; ck text[]; chats jsonb; total int;
 boundary timestamptz; bi int; bid bigint; backwards int; forwards int; result jsonb; meta jsonb;
begin
 if op='alias' then
  if target is null or target !~ '^M[0-9]{1,18}$' or length(coalesce(p->>'alias',''))>80 then
   raise exception 'Invalid sender label'; end if;
  select m.* into a from public.messages m join public.chats t on t.case_id=cid and t.chat_key=m.chat_key
    where m.case_id=cid and m.id=substr(target,2)::bigint and t.status='active' and nullif(m.sender_id,'') is not null;
  if not found then raise exception 'Sender unavailable';end if;
  insert into public.participants(case_id,sender_key,display_name,updated_by)
    values(cid,encode(sha256(convert_to(jsonb_build_array(a.chat_key,a.sender_id)::text,'utf8')),'hex'),nullif(trim(p->>'alias'),''),me)
    on conflict(case_id,sender_key) do update set display_name=excluded.display_name,updated_by=me,updated_at=now()
    where public.participants.display_name is not distinct from nullif(p->>'previous','')
    returning jsonb_build_object('ref',target,'alias',display_name) into result;
  if not found then raise exception 'The label changed. Refresh this chat before editing.';end if;
  meta:=result;
 elsif op='catalog' then
  with hits as materialized (
   select t.id,t.name,t.account_key account,t.type kind,t.message_count qty,t.first_ts,t.last_ts,t.category,t.chat_key
   from public.chats t where t.case_id=cid and t.status='active'
    and (q='' or strpos(lower(concat_ws(' ',t.name,t.account_key,t.chat_id,t.category)),lower(q))>0)
    and (bucket='' or t.type=bucket)
    and (coalesce(p->>'platform','')='' or split_part(t.account_key,':',1)=p->>'platform')
    and (who is null or (t.account_key=p->>'account' and exists(select from public.messages m
       where m.case_id=cid and m.chat_key=t.chat_key and m.sender_id=who)))
  ), page as (select * from hits order by case when p->>'sort'='size' then qty end desc,
    case when p->>'sort'='name' then lower(name) end,last_ts desc nulls last,id limit 50 offset skip)
  select jsonb_build_object('count',(select count(*) from hits),'rows',coalesce(jsonb_agg(
   (to_jsonb(t)-'chat_key')||jsonb_build_object('preview',(
    select left(coalesce(nullif(m.text,''),m.file_name,m.media_type),100) from public.messages m where m.case_id=cid
    and m.chat_key=t.chat_key order by m.ts desc,m.source_index desc,m.id desc limit 1))
    order by case when p->>'sort'='size' then t.qty end desc,case when p->>'sort'='name' then lower(t.name) end,
     t.last_ts desc nulls last,t.id),'[]')) into result from page t;
  meta:=jsonb_build_object('folders',jsonb_path_query_array(result,'$.rows[*].id'));
 elsif op in ('thread','analysis') then
  if target is not null then
   if target !~ '^M[0-9]{1,18}$' then raise exception 'Invalid message reference';end if;
   select * into a from public.messages where case_id=cid and id=substr(target,2)::bigint;
   if not found then raise exception 'Message unavailable';end if;
  end if;
  folders:=array(select v::uuid from jsonb_array_elements_text(p->'folders') v);
  if cardinality(folders)=0 and target is not null then
   folders:=array(select id from public.chats where case_id=cid and chat_key=a.chat_key);
  end if;
  if cardinality(folders) not between 1 and 12 then raise exception 'Select 1 to 12 chats';end if;
  select array_agg(chat_key),sum(message_count),jsonb_agg(jsonb_build_object('id',id,'name',name,
    'account',account_key,'category',category,'kind',type,'total',message_count,'first',first_ts,'last',last_ts)
    order by array_position(folders,id)) into ck,total,chats from public.chats
    where case_id=cid and id=any(folders) and status='active';
  if cardinality(ck) is distinct from cardinality(folders) or (target is not null and not a.chat_key=any(ck))
   then raise exception 'Chat unavailable. Check the active sources.';end if;
  if op='thread' then
   if pos in ('before','after','around') and target is not null then
    boundary:=a.ts;bi:=a.source_index;bid:=a.id;
   elsif pos='day' and p->>'day' is not null then
    boundary:=(p->>'day')::date::timestamp at time zone 'Asia/Kolkata';bi:=-1;bid:=0;
   elsif pos in ('first','last') then
    boundary:=case when pos='last' then 'infinity'::timestamptz else '-infinity'::timestamptz end;bi:=-1;bid:=0;
   else raise exception 'Choose a valid point in the conversation';end if;
   backwards:=case when pos='around' then 18 when pos in ('last','before') then 40 else 0 end;
   forwards:=case when pos='around' then 22 when pos in ('last','before') then 0 else 40 end;
   with eligible as not materialized (
    select m.id,m.ts,m.source_index from public.messages m where m.case_id=cid and m.chat_key=any(ck)
     and (who is null or (m.sender_id=who and m.account_key=p->>'account'))
     and (q='' or (coalesce((p->>'partial')::boolean,false) and strpos(lower(m.text),lower(q))>0)
       or (not coalesce((p->>'partial')::boolean,false) and m.search @@ websearch_to_tsquery('simple'::regconfig,q)))
     and (bucket='' or (bucket='media' and m.media_type is not null) or
       (bucket='unknown' and nullif(m.sender_id,'') is null) or
       (bucket='versions' and exists(select from public.messages s where s.case_id=cid and s.account_key=m.account_key
          and s.chat_id=m.chat_id and s.message_id=m.message_id and s.id<>m.id)) or
       (bucket in ('pinned','verified','needs context','disputed') and (select case when bucket='pinned' then r.pinned
          else r.verdict=bucket end from public.evidence_reviews r where r.case_id=cid and r.ref='M'||m.id order by r.id desc limit 1)))
   ), prev as materialized (
    select * from eligible where (ts,source_index,id)<(boundary,bi,bid)
    order by ts desc,source_index desc,id desc limit backwards+1
   ), nxt as materialized (
    select * from eligible where (ts,source_index,id)>=(boundary,bi,bid)
      and (pos<>'after' or id<>bid) order by ts,source_index,id limit forwards+1
   ), page as (
    (select * from prev order by ts desc,source_index desc,id desc limit backwards)
    union all (select * from nxt order by ts,source_index,id limit forwards)
   )
   select jsonb_build_object('chats',chats,'total',total,
    'count',case when q='' and who is null and bucket='' then total else (select count(*) from eligible) end,
    'older',pos='after' or (select count(*) from prev)>backwards,
    'newer',pos='before' or (select count(*) from nxt)>forwards,
    'rows',coalesce(jsonb_agg(jsonb_build_object('ref','M'||m.id,'mid',m.message_id::text,'idx',m.source_index,
      'alias',(select u.display_name from public.participants u where u.case_id=cid and
      u.sender_key=encode(sha256(convert_to(jsonb_build_array(m.chat_key,m.sender_id)::text,'utf8')),'hex')),
      'folder',t.id,'account',m.account_key,'sender',m.sender_id,'display',m.provenance->>'name','ts',m.ts,
      'body',left(m.text,6000),'long',length(m.text)>6000,'media',m.media_type,'filename',m.file_name,'certain',m.order_certain,
      'label',rv.label,'pinned',rv.pinned,'verdict',rv.verdict,'note',left(rv.note,240))
      order by m.ts,m.source_index,m.id),'[]')) into result from page z join public.messages m on m.id=z.id and m.case_id=cid
    join public.chats t on t.case_id=cid and t.chat_key=m.chat_key
    left join lateral (select * from public.evidence_reviews r where r.case_id=cid and r.ref='M'||m.id order by r.id desc limit 1)rv on true;
  else
   with entries as materialized (
    select m.id,m.message_id,m.chat_key,m.account_key,m.sender_id,m.provenance->>'name' display,m.ts,m.media_type,m.order_certain,
     lag(m.ts) over(order by m.ts,m.source_index,m.id) prior,
     extract(hour from m.ts at time zone 'Asia/Kolkata')::int hr
    from public.messages m where m.case_id=cid and m.chat_key=any(ck)
   ), people as (select account_key account,sender_id sender,max(display) display,count(*) qty,min(ts) first_ts,max(ts) last_ts
      from entries where nullif(sender_id,'') is not null group by account_key,sender_id),
   hours as (select hr,count(*) qty from entries group by hr),
   versions as (select count(*) qty from entries group by chat_key,message_id having count(*)>1)
   select jsonb_build_object('total',count(*),'unknown',count(*) filter(where nullif(sender_id,'') is null),
     'media',count(media_type),'uncertain',count(*) filter(where not order_certain),
     'days',count(distinct (ts at time zone 'Asia/Kolkata')::date),
     'peopleCount',(select count(*) from people),
     'people',coalesce((select jsonb_agg(x) from (select * from people order by qty desc,account,sender limit 40 offset skip)x),'[]'),
     'repeats',coalesce((select jsonb_agg(x) from (
        select lower(trim(m.text)) phrase,count(*) qty,count(distinct m.chat_key) chats
        from public.messages m where m.case_id=cid and m.chat_key=any(ck) and m.media_type is null
        and length(trim(m.text)) between 8 and 160 group by 1 having count(*)>=2
        order by 3 desc,2 desc,1 limit 8)x),'[]'),
     'versions',coalesce((select sum(qty) from versions),0),
     'hours',coalesce((select jsonb_agg(hours order by hr) from hours),'[]'),
     'gaps',coalesce((select jsonb_agg(x) from (select 'M'||id ref,ts,prior from entries where ts-prior>=interval '24 hours'
        order by ts-prior desc,ts,id limit 5)x),'[]')) into result from entries;
  end if;
 elsif op='desk' then
  with latest as materialized (
   select distinct on (r.ref) r.ref,r.verdict,r.pinned,r.label,r.created_at,r.note from public.evidence_reviews r
   where r.case_id=cid order by r.ref,r.id desc
  ), active as materialized (
   select r.*,e.ts,e.name,left(e.body,240) body,e.display,e.sender,e.mid from latest r join casefile_private.evidence e
    on e.case_id=cid and e.id=substr(r.ref,2)::bigint and e.ref=r.ref and e.status='active'
  ), hits as (select * from active where (bucket='open' and verdict in ('disputed','needs context') or bucket=verdict
      or bucket='pinned' and pinned or bucket='all') and (q='' or strpos(lower(concat_ws(' ',name,label,note,body)),lower(q))>0))
  select jsonb_build_object('reviewed',count(*),'verified',count(*) filter(where verdict='verified'),
    'disputed',count(*) filter(where verdict='disputed'),'pending',count(*) filter(where verdict='needs context'),
    'pinned',count(*) filter(where pinned),'count',(select count(*) from hits),
    'rows',coalesce((select jsonb_agg(x) from (select * from hits order by created_at desc,ref limit 30 offset skip)x),'[]'))
   into result from active;
 else raise exception 'Unknown reader operation';end if;
 if op not in ('catalog','alias') then meta:=jsonb_build_object('folders',folders,'visible',jsonb_path_query_array(result,'$.rows[*].ref'),
  'gaps',jsonb_path_query_array(result,'$.gaps[*].ref'));end if;
 insert into public.audit_log(case_id,actor,action,entity,entity_id,detail)
 values(cid,me,'reader_'||op,'evidence',coalesce(folders[1],cid)::text,meta);
 return result;
end $$;
create function public.case_reader(cid uuid,op text,p jsonb default '{}') returns jsonb language sql security invoker set search_path='' as $$
 select casefile_private.reader(cid,op,p)
$$;
revoke all on function public.case_reader(uuid,text,jsonb),casefile_private.reader(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.case_reader(uuid,text,jsonb),casefile_private.reader(uuid,text,jsonb) to authenticated;

-- Keep Instagram part metadata available in the existing inspector.
create or replace function casefile_private.review(cid uuid,op text,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 me uuid:=casefile_private.access(cid,op in ('organize','annotate'));
 q text:=left(trim(coalesce(p->>'q','')),240);
 target text:=p->>'ref';
 fid uuid:=(p->>'folder')::uuid;
 skip int:=greatest(0,coalesce((p->>'offset')::int,0));
 bucket text:=coalesce(p->>'status','active');
 result jsonb; info jsonb:='{}'; item record; previous bigint;
begin
 if op='folders' then
  with folders as (
   select id,name,account_key account,type kind,message_count qty,last_ts,category,status
    from public.chats where case_id=cid
   union all
   select s.id,s.name,s.kind,s.kind,i.done,s.created_at,s.category,
     case when s.deleted_at is not null then 'trash' else 'active' end from public.sources s
     join public.ingest_jobs i on (s.case_id,s.id)=(i.case_id,i.source_id)
     where s.case_id=cid and i.chats=0
  ), hits as materialized (select * from folders where status=bucket and
    (q='' or strpos(lower(concat_ws(' ',name,account,category,kind)),lower(q))>0))
  select jsonb_build_object('count',(select count(*) from hits),'rows',coalesce((select jsonb_agg(x) from (
    select * from hits order by case when p->>'sort'='size' then qty end desc,
    case when p->>'sort'='name' then lower(name) end,last_ts desc nulls last,id limit 60 offset skip)x),'[]')) into result;
 elsif op='organize' then
  if bucket not in ('active','trash') then raise exception 'Unknown state';end if;
  if coalesce((p->>'categoryOnly')::boolean,false) then
   update public.chats set category=left(trim(p->>'category'),80),updated_at=now()
    where case_id=cid and id=fid and status='active' and category is not distinct from (p->>'previous');
   if not found then raise exception 'Chat changed. Refresh before saving the category.';end if;
  else
  update public.chats set status=bucket,category=left(trim(p->>'category'),80),
    deleted_at=case when bucket='trash' then now() end,updated_at=now() where case_id=cid and id=fid;
  if not found then
    update public.sources set category=left(trim(p->>'category'),80),deleted_at=case when bucket='trash' then now() end
     where case_id=cid and id=fid and kind in ('document','json','csv');
    if not found then raise exception 'Source unavailable';end if;
  end if;
  end if;
  result:=jsonb_build_object('id',fid,'status',bucket);info:=result;
 elsif op in ('item','annotate') then
  if target is null or target!~'^[MD][0-9]{1,18}$' then raise exception 'Invalid reference';end if;
  select * into item from casefile_private.evidence e where e.case_id=cid and e.ref=target and e.id=substring(target from 2)::bigint;
  if not found then raise exception 'Evidence unavailable';end if;
  if op='annotate' then
   perform pg_advisory_xact_lock(hashtextextended(cid::text||target,1));
   select id into previous from public.evidence_reviews where case_id=cid and ref=target order by id desc limit 1;
   if previous is distinct from (p->>'previous')::bigint then raise exception 'Another reviewer saved a change. Reopen the record first.';end if;
   insert into public.evidence_reviews(case_id,ref,actor,label,note,verdict,pinned)
     values(cid,target,me,coalesce(trim(p->>'label'),''),coalesce(p->>'note',''),p->>'verdict',coalesce((p->>'pinned')::boolean,false));
  end if;
  select jsonb_build_object('item',to_jsonb(item)-'search','file',s.name,'sha256',s.sha256,
   'origin',(select m.provenance from public.messages m where m.case_id=cid and m.id=item.id and item.mid is not null),
   'history',coalesce((select jsonb_agg(x) from (
     select r.id,r.label,r.note,r.verdict,r.pinned,r.created_at,u.email from public.evidence_reviews r
     join auth.users u on r.actor=u.id where r.case_id=cid and r.ref=target order by r.id desc limit 20)x),'[]'),
   'context',(select jsonb_agg(x order by x.ts,x.idx,x.id) from (
     (select e.ref,e.id,e.idx,e.ts,left(e.body,400) body,e.display,e.sender,e.mid from casefile_private.evidence e
      where e.case_id=cid and e.folder=item.folder and
      (coalesce(e.ts,'-infinity'),e.idx,e.id)<(coalesce(item.ts,'-infinity'),item.idx,item.id)
      order by e.ts desc,e.idx desc,e.id desc limit 5)
     union all
     (select e.ref,e.id,e.idx,e.ts,left(e.body,400),e.display,e.sender,e.mid from casefile_private.evidence e
      where e.case_id=cid and e.folder=item.folder and
      (coalesce(e.ts,'-infinity'),e.idx,e.id)>=(coalesce(item.ts,'-infinity'),item.idx,item.id)
      order by e.ts,e.idx,e.id limit 6))x))
   into result from public.sources s where s.case_id=cid and s.id=item.source_id;
  info:=jsonb_build_object('ref',target,'visible',jsonb_path_query_array(result,'$.context[*].ref'));
 elsif op='find' then
  -- Avoid loading text for the complete result set. Join full records only for the requested page.
  with hits as materialized (
    select e.id,e.ref,e.ts,e.idx,e.folder from casefile_private.evidence e
     where e.case_id=cid and e.status='active' and (fid is null or e.folder=fid)
     and (q='' or (not coalesce((p->>'partial')::boolean,false) and e.search @@ websearch_to_tsquery('simple'::regconfig,q))
        or (coalesce((p->>'partial')::boolean,false) and e.body ilike '%'||replace(replace(replace(q,chr(92),chr(92)||chr(92)),'%',chr(92)||'%'),'_',chr(92)||'_')||'%'))
     and (coalesce(p->>'label','')='' or lower(e.category)=lower(p->>'label') or
      exists(select from (select r.label from public.evidence_reviews r where r.case_id=cid and r.ref=e.ref order by r.id desc limit 1)v where lower(v.label)=lower(p->>'label')))
     and (not coalesce((p->>'pins')::boolean,false) or
       (select r.pinned from public.evidence_reviews r where r.case_id=cid and r.ref=e.ref order by r.id desc limit 1))
  ), page as (select *,row_number() over(order by case when p->>'sort'='recent' then ts end desc nulls last,
     ts nulls last,folder,idx,id) rn from hits order by rn limit 40 offset skip)
  select jsonb_build_object('count',(select count(*) from hits),'rows',coalesce((select jsonb_agg(
    jsonb_build_object('ref',e.ref,'name',e.name,'ts',e.ts,'idx',e.idx,'mid',e.mid,'display',e.display,'sender',e.sender,
     'body',left(e.body,420),'media',e.media,'filename',e.filename,'category',e.category,'verdict',v.verdict,'label',v.label,'pinned',v.pinned)
     order by page.rn) from page join casefile_private.evidence e on e.case_id=cid and e.id=page.id and e.ref=page.ref
     left join lateral (select * from public.evidence_reviews r where r.case_id=cid and r.ref=e.ref order by r.id desc limit 1)v on true),'[]')) into result;
  info:=jsonb_build_object('visible',jsonb_path_query_array(result,'$.rows[*].ref'));
 elsif op='links' then
  -- Exact shared sender IDs, partitioned by platform and account. Names alone never merge accounts.
  with pairs as (select m.account_key,m.sender_id,m.chat_key,count(*) qty,min(m.id) example
   from public.messages m join public.chats c on c.case_id=m.case_id and c.chat_key=m.chat_key
   where m.case_id=cid and c.status='active' and m.sender_id is not null group by 1,2,3),
  top_senders as (select account_key,sender_id,count(*) chats,sum(qty) qty from pairs
    group by 1,2 having count(*)>1 order by 3 desc,4 desc limit 30)
  select coalesce(jsonb_agg(jsonb_build_object('account',t.account_key,'sender',t.sender_id,'chats',t.chats,'qty',t.qty,
    'edges',(select jsonb_agg(x) from (select c.name,pair.qty,'M'||pair.example ref from pairs pair join public.chats c
      on c.case_id=cid and c.chat_key=pair.chat_key where pair.account_key=t.account_key and pair.sender_id=t.sender_id
      order by pair.qty desc limit 12)x)) order by t.chats desc,t.qty desc),'[]') into result from top_senders t;
 else raise exception 'Unknown evidence operation';end if;
 insert into public.audit_log(case_id,actor,action,entity,entity_id,detail)values(cid,me,op,'evidence',coalesce(target,fid::text,cid::text),info);
 return result;
end $$;
