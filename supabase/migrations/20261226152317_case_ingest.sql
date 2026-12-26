-- Ingestion checkpoints and originals commit in the same transaction.
alter table public.ingest_jobs add unique(case_id,source_id), add column added int not null default 0,
 add column chats int not null default 0,add column registered int not null default 0,
 add check(registered between 0 and chats and added between 0 and done);
create function casefile_private.access(cid uuid,writing boolean) returns uuid
language plpgsql security definer set search_path='' as $$
declare r text; st text;
begin
 if casefile_private.my_role(cid) is null then raise exception 'Case unavailable' using errcode='42501'; end if;
 select status into st from public.cases where id=cid and deleted_at is null for share;
 r:=casefile_private.my_role(cid);
 if st is null or r is null or (writing and (st<>'open' or r='viewer')) then
   raise exception 'Case unavailable or read only' using errcode='42501'; end if;
 return auth.uid();
end $$;
revoke all on function casefile_private.access(uuid,boolean) from public,anon,authenticated;

create function casefile_private.ingest(cid uuid,op text,p jsonb) returns jsonb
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
  if not coalesce(p->>'kind' in ('telegram_export','whatsapp_export','document','csv','json')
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
   prefix:=case src.kind when 'telegram_export' then 'tg:' else 'wa:' end;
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
       src.id,case when display is null then '{}'::jsonb else jsonb_build_object('name',display) end,views,coalesce(certain,true)
       from jsonb_to_recordset(rows_json)x(a text,c text,mid bigint,sender text,ts timestamptz,body text,media text,
         filename text,idx int,display text,views int,certain boolean)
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
create function public.case_ingest(cid uuid,op text,p jsonb default '{}') returns jsonb language sql security invoker set search_path='' as $$
 select casefile_private.ingest(cid,op,p)
$$;
revoke all on function casefile_private.ingest(uuid,text,jsonb),public.case_ingest(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function casefile_private.ingest(uuid,text,jsonb),public.case_ingest(uuid,text,jsonb) to authenticated;
