-- Investigation entries are revisioned. A correction or removal appends another revision.
create table public.case_entries (
 id bigint generated always as identity primary key,
 case_id uuid not null references public.cases(id), chain uuid not null default gen_random_uuid(),
 kind text not null check(kind in ('question','observation','event','claim','contradiction','gap','note','story','link','watch','entity','forecast','brief')),
 title text not null check(length(trim(title)) between 1 and 180), body text not null default '' check(length(body)<=12000),
 state text not null check(state in ('open','review','supported','disputed','answered','closed')),
 subject text not null default '' check(length(subject)<=140), object text not null default '' check(length(object)<=140),
 ts timestamptz, saved_filter jsonb check(saved_filter is null or (kind='watch' and jsonb_typeof(saved_filter)='object' and length(saved_filter::text)<=2500)), refs jsonb not null default '[]', removed boolean not null default false,
 created_at timestamptz not null default now(), actor uuid not null references auth.users(id)
);
alter table public.case_entries enable row level security;
revoke all on public.case_entries from public,anon,authenticated;
grant select(case_id) on public.case_entries to authenticated;
create policy member_read on public.case_entries for select to authenticated using(casefile_private.my_role(case_id) is not null);
create index entry_history on public.case_entries(case_id,chain,id desc);
create trigger protect_case_entries before update or delete on public.case_entries for each row execute function casefile_private.immutable();

create view casefile_private.entries with (security_invoker=true) as
 select distinct on(case_id,chain) * from public.case_entries order by case_id,chain,id desc;
-- Every tool, including assistant retrieval, reads the same active records.
create view casefile_private.material with (security_invoker=true) as
 select e.case_id,e.ref,e.ts,e.folder,e.name title,e.body,e.account,e.category,e.sender,e.display,e.mid,e.idx,e.filename,
   case when e.mid is null then 'document' when e.account like 'ig:%' then 'instagram' when e.account like 'wa:%' then 'whatsapp' else 'telegram' end kind,
   e.search,e.chat_key,null::text state,null::text subject,null::text object,'[]'::jsonb refs,e.source_id,e.certain,null::timestamptz recorded
 from casefile_private.evidence e where e.status='active'
 union all
 select case_id,'R'||id,coalesce(ts,created_at),chain,title,body,'register',null,null,null,null,null,null,kind,
   to_tsvector('simple'::regconfig,title||' '||body||' '||subject||' '||object),null,state,subject,object,refs,null,null,created_at
 from casefile_private.entries where not removed
 union all
 select case_id,'H'||id,created_at,id,title,statement,'assistant',null,null,null,null,null,null,'hypothesis',
   to_tsvector('simple'::regconfig,title||' '||statement),null,status,null,null,supporting,null,null,created_at
 from public.hypotheses where deleted_at is null
 union all
 select case_id,'B'||id,created_at,id,title,body,'assistant',null,null,null,null,null,null,'brief',
   to_tsvector('simple'::regconfig,title||' '||body),null,'saved',null,null,citations,null,null,created_at
 from public.briefs where deleted_at is null;
revoke all on casefile_private.material,casefile_private.entries from public,anon,authenticated;

create function casefile_private.collect(cid uuid,filters jsonb,purpose text) returns jsonb
language plpgsql security invoker set search_path='' set timezone='UTC' as $$
declare
 term text:=left(trim(coalesce(filters->>'q','')),240); k text:=coalesce(filters->>'kind','');
 st text:=coalesce(filters->>'state',''); ordering text:=coalesce(filters->>'sort','latest');
 sel jsonb:=filters->'refs'; result jsonb; skip int:=greatest(0,coalesce((filters->>'offset')::int,0));
 page_size int:=case when purpose='scan' then 500 when purpose='packet' then 32 else 40 end;
 start_at timestamptz:=nullif(filters->>'from','')::date::timestamp at time zone 'Asia/Kolkata';
 finish_at timestamptz:=(nullif(filters->>'to','')::date+1)::timestamp at time zone 'Asia/Kolkata';
begin
 if sel is not null and jsonb_typeof(sel)<>'array' then raise exception 'Invalid record list';end if;
 if sel is not null and jsonb_array_length(sel) not between 1 and 32 then raise exception 'Choose 1 to 32 records';end if;
 if finish_at<=start_at then raise exception 'Check the date range';end if;
 with aliases as materialized (
  select sender_key from public.participants where case_id=cid and term<>'' and strpos(lower(display_name),lower(term))>0
 ), latest as materialized (
   select distinct on(ref) ref,label,note,pinned,verdict from public.evidence_reviews where case_id=cid order by ref,id desc
 ), hits as materialized (
   select m.ref,m.folder,m.kind,m.ts,m.idx,m.title,m.source_id,
    case when ordering='sender' then coalesce(m.display,m.sender) when ordering='category' then m.category when ordering='label' then nullif(r.label,'') end sort_value,
    coalesce(m.state,r.verdict,'unreviewed') status,r.pinned
   from casefile_private.material m left join latest r on r.ref=m.ref
   where m.case_id=cid and (sel is null or sel ? m.ref)
    and (start_at is null or m.ts>=start_at) and (finish_at is null or m.ts<finish_at)
    and (k='' or m.kind=k or k='register' and m.account='register' or k='messages' and m.mid is not null
       or k='pinned' and r.pinned or k='reviewed' and r.ref is not null or k='board' and m.account='assistant' or k='unresolved' and m.kind in ('gap','contradiction') and m.state<>'closed')
    and (coalesce(filters->>'category','')='' or lower(m.category)=lower(filters->>'category'))
    and (coalesce(filters->>'label','')='' or lower(r.label)=lower(filters->>'label'))
    and (st='' or coalesce(m.state,r.verdict,'unreviewed')=st or st='pending' and m.state in ('open','review'))
    and (term='' or m.search @@ websearch_to_tsquery('simple'::regconfig,term)
       or strpos(lower(concat_ws(' ',m.ref,m.title,m.category,m.account,m.display,m.sender,r.label,r.note,m.filename)),lower(term))>0
       or (exists(select 1 from aliases) and m.mid is not null and
        encode(sha256(convert_to(jsonb_build_array(m.chat_key,m.sender)::text,'utf8')),'hex') in (select sender_key from aliases))
       or (coalesce((filters->>'partial')::boolean,false) and strpos(lower(m.body),lower(term))>0))
 ), ranked as (
  select h.*,case when purpose='packet' and sel is null then
   row_number() over(partition by h.folder order by h.pinned desc nulls last,
       case when ordering='oldest' then h.ts end asc nulls last,h.ts desc nulls last,h.idx,h.ref) end slot,
    case when purpose='packet' and sel is null then
     row_number() over(partition by coalesce(h.source_id,h.folder) order by h.pinned desc nulls last,
      case when ordering='oldest' then h.ts end asc nulls last,h.ts desc nulls last,h.idx,h.ref) end source_slot
    from hits h
 ), page as materialized (
  select * from ranked order by (source_slot=1) desc nulls last, slot asc nulls last,
    case when purpose='packet' then pinned end desc nulls last,
    lower(sort_value) nulls last,case when ordering='name' then lower(title) end,case when ordering='kind' then kind end,
    case when ordering='status' then status end,case when ordering='oldest' then ts end asc nulls last,
    ts desc nulls last,idx,ref limit page_size offset skip
 ), numbered as (select page.*,row_number() over() ord from page)
 select jsonb_build_object('count',(select count(*) from hits),
   'sources',(select count(distinct source_id) from hits),
   'groups',(select count(distinct folder) from hits),'first',(select min(ts) from hits),'last',(select max(ts) from hits),
   'undated',(select count(*) from hits where ts is null),'pinned',(select count(*) from hits where pinned),
   'largest_files',case when purpose='packet' then coalesce((select jsonb_agg(stats) from
     (select source_id,count(*) records,min(ts) earliest,max(ts) latest,count(*) filter(where pinned) pins,
       count(*) filter(where status='disputed') disputed from hits where source_id is not null
       group by source_id order by 2 desc,1 limit 12) stats),'[]') end,
   'recent_months_ist',case when purpose='packet' then coalesce((select jsonb_object_agg(period_key,qty) from
    (select to_char(ts at time zone 'Asia/Kolkata','YYYY-MM') as period_key,count(*) qty from hits where ts is not null group by 1 order by 1 desc limit 36) months),'{}') end,
   'statuses',coalesce((select jsonb_object_agg(status,qty) from (select status,count(*) qty from hits group by status)y),'{}'),
   'breakdown',coalesce((select jsonb_object_agg(kind,qty) from (select kind,count(*) qty from hits group by kind)x),'{}'),
   'rows',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'ref',m.ref,'source',m.title,'kind',m.kind,'status',n.status,'folder',m.folder,'time_utc',m.ts,'registered_utc',m.recorded,'order_certain',m.certain,'index',m.idx,'source_id',m.source_id,
    'original_id',m.mid,'sender',coalesce(m.display,m.sender),'sender_id',m.sender,'account',m.account,'file',m.filename,
    'category',m.category,'subject',nullif(m.subject,''),'object',nullif(m.object,''),'refs',m.refs,
    'label',r.label,'pinned',r.pinned,'note',left(r.note,1200),
    'investigator_alias',(select u.display_name from public.participants u where u.case_id=cid and
      u.sender_key=encode(sha256(convert_to(jsonb_build_array(m.chat_key,m.sender)::text,'utf8')),'hex')),
    'text',left(m.body,case purpose when 'packet' then 1600 when 'scan' then 4096 when 'detail' then 12000 else 360 end),
    'saved_filter',case when m.kind='watch' and purpose='list' then
     (select saved_filter from public.case_entries v where v.case_id=cid and v.id=substr(m.ref,2)::bigint) end,
    'truncated',length(m.body)>case purpose when 'packet' then 1600 when 'scan' then 4096 when 'detail' then 12000 else 360 end))
      order by case when purpose='packet' then n.ts end asc nulls last,case when purpose='packet' then n.idx end,n.ord)
     from numbered n join casefile_private.material m on m.case_id=cid and m.folder=n.folder and m.ref=n.ref
     left join latest r on r.ref=m.ref),'[]')) into result;
 if sel is not null and jsonb_array_length(result->'rows')<>jsonb_array_length(sel) then
   raise exception 'Choose distinct active records. A record may be unavailable in this case.';end if;
 return result;
end $$;
revoke all on function casefile_private.collect(uuid,jsonb,text) from public,anon,authenticated;

create function casefile_private.desk(cid uuid,op text,p jsonb) returns jsonb
language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare
 me uuid:=casefile_private.access(cid,op in ('save','remove','restore'));
 prev public.case_entries; next_id bigint; target text:=p->>'ref'; result jsonb; evidence jsonb:=coalesce(p->'refs','[]');
begin
 if op in ('save','remove','restore') then
  if target is not null then
   if target!~'^R[0-9]{1,18}$' then raise exception 'Invalid entry';end if;
   select * into prev from public.case_entries where case_id=cid and id=substring(target from 2)::bigint;
   if not found then raise exception 'Entry unavailable';end if;
   perform pg_advisory_xact_lock(hashtextextended(prev.chain::text,11));
   if exists(select 1 from public.case_entries where case_id=cid and chain=prev.chain and id>prev.id)
     or prev.removed is distinct from (op='restore') then raise exception 'This entry changed. Refresh before editing.';end if;
  elsif op<>'save' then raise exception 'Select an entry';end if;
  if op='save' then
   if jsonb_typeof(evidence)<>'array' or jsonb_array_length(evidence)>16 then raise exception 'Attach up to 16 references';end if;
   if jsonb_array_length(evidence)>0 then perform casefile_private.collect(cid,jsonb_build_object('refs',evidence),'detail'); end if;
   if p->>'kind'='link' and (coalesce(trim(p->>'subject'),'')='' or coalesce(trim(p->>'object'),'')='' or
      lower(trim(p->>'subject'))=lower(trim(p->>'object'))) then raise exception 'Choose two different endpoints';end if;
   if p->>'state'='answered' and coalesce(trim(p->>'body'),'')='' then raise exception 'Write the answer first';end if;
   if p->>'kind'='watch' and p->'saved_filter' is not null and p->'saved_filter'<>'null'::jsonb then
    if jsonb_typeof(p->'saved_filter')<>'object' or
      (p->'saved_filter')-array['kind','state','sort','from','to','category','label','q','partial']<>'{}'::jsonb
      or exists(select from jsonb_each(p->'saved_filter') t where jsonb_typeof(t.value)<>(case when t.key='partial' then 'boolean' else 'string' end)) then
      raise exception 'Invalid saved filters';end if;
   end if;
   insert into public.case_entries(case_id,chain,kind,title,body,state,subject,object,ts,refs,actor,saved_filter)
    values(cid,coalesce(prev.chain,gen_random_uuid()),p->>'kind',trim(p->>'title'),coalesce(p->>'body',''),coalesce(p->>'state','open'),
     coalesce(trim(p->>'subject'),''),coalesce(trim(p->>'object'),''),nullif(p->>'ts','')::timestamptz,evidence,me,case when p->>'kind'='watch' then nullif(p->'saved_filter','null'::jsonb) end) returning id into next_id;
  else
   insert into public.case_entries(case_id,chain,kind,title,body,state,subject,object,ts,refs,removed,actor,saved_filter)
    values(cid,prev.chain,prev.kind,prev.title,prev.body,prev.state,prev.subject,prev.object,prev.ts,prev.refs,op='remove',me,prev.saved_filter) returning id into next_id;
  end if;
  result:=jsonb_build_object('ref','R'||next_id);
 elsif op='entry' then
  if target is null or target!~'^R[0-9]{1,18}$' then raise exception 'Invalid entry';end if;
  select * into prev from public.case_entries where case_id=cid and id=substr(target,2)::bigint;
  if not found then raise exception 'Entry unavailable';end if;
  select jsonb_build_object('item',to_jsonb(prev)||jsonb_build_object('ref',target),'history',
    (select jsonb_agg(x) from (select 'R'||id ref,title,state,removed,actor,created_at from public.case_entries where case_id=cid and chain=prev.chain order by id desc limit 100)x)) into result;
 elsif op='detail' then
  result:=casefile_private.collect(cid,jsonb_build_object('refs',jsonb_build_array(target)),'detail')#>'{rows,0}';
 elsif op in ('list','scan','packet') then
  result:=casefile_private.collect(cid,p,op);
 elsif op='removed' then
  select jsonb_build_object('count',count(*),'rows',coalesce((select jsonb_agg(x) from (
    select 'R'||id ref,title,kind,created_at,state from casefile_private.entries where case_id=cid and removed
    order by id desc limit 50 offset greatest(0,(p->>'offset')::int))x),'[]'))
  into result from casefile_private.entries where case_id=cid and removed;
 elsif op='inventory' then
  select jsonb_build_object('count',count(*),'rows',coalesce((select jsonb_agg(x) from (
    select s.id,s.name,s.kind,s.sha256,s.created_at,s.byte_size,j.added,j.done,j.total,j.status,j.chats
    from public.sources s left join public.ingest_jobs j on j.source_id=s.id and j.case_id=cid
    where s.case_id=cid and s.deleted_at is null order by s.created_at desc,s.id limit 50 offset greatest(0,(p->>'offset')::int))x),'[]'))
  into result from public.sources where case_id=cid and deleted_at is null;
 elsif op='graph' then
  select jsonb_build_object('count',count(*),'rows',coalesce((select jsonb_agg(x) from (
    select 'R'||id ref,subject,object,title,state,kind,refs from casefile_private.entries where case_id=cid and not removed
    and kind in ('link','entity') order by id desc limit 1000)x),'[]')) into result from casefile_private.entries where case_id=cid and not removed and kind in ('link','entity');
 elsif op='summary' then
  with activity as materialized (
   select (m.ts at time zone 'Asia/Kolkata')::date d,count(*) qty from public.messages m join public.chats c on
    c.case_id=m.case_id and c.chat_key=m.chat_key where m.case_id=cid and c.status='active' and m.ts is not null group by 1
  )
  select jsonb_build_object('messages',coalesce(sum(qty),0),'first',min(d),'last',max(d),
    'days',coalesce((select jsonb_agg(x order by x.d) from (select * from activity order by d desc limit 120)x),'[]'),
    'sources',(select count(*) from public.sources where case_id=cid and deleted_at is null),
    'chats',(select count(*) from public.chats where case_id=cid and status='active'),
    'questions',(select count(*) from casefile_private.entries where case_id=cid and not removed and kind='question' and state in ('open','review')),
    'gaps',(select count(*) from casefile_private.entries where case_id=cid and not removed and kind in ('gap','contradiction') and state<>'closed'),
    'uncertain',(select count(*) from public.chats c where c.case_id=cid and c.status='active' and c.chat_key in (select m.chat_key from public.messages m where m.case_id=cid and not m.order_certain)),
    'partial',(select count(*) from public.ingest_jobs where case_id=cid and status<>'done')) into result from activity;
 else raise exception 'Unknown workspace request'; end if;
 insert into public.audit_log(case_id,actor,action,entity,entity_id,detail)
 values(cid,me,'desk_'||op,'workspace',coalesce(result->>'ref',target,cid::text),
 jsonb_build_object('prior',target,'refs',jsonb_path_query_array(result,'$.rows[*].ref'),'sources',jsonb_path_query_array(result,'$.rows[*].id')));
 return result;
end $$;
create function public.case_desk(cid uuid,op text,p jsonb default '{}') returns jsonb language sql security invoker set search_path='' as $$
 select casefile_private.desk(cid,op,p)
$$;
revoke all on function casefile_private.desk(uuid,text,jsonb),public.case_desk(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function casefile_private.desk(uuid,text,jsonb),public.case_desk(uuid,text,jsonb) to authenticated;
