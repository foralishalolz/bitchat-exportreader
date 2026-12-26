-- A stable reference is M + internal message PK or D + document block PK. Source IDs remain separate.
set local search_path=public,extensions,pg_catalog;
alter table public.sources add column category text;
alter table public.source_records add column search tsvector generated always as
 (to_tsvector('simple'::regconfig,coalesce(payload->>'body',''))) stored;
create index records_fts on public.source_records using gin(search);
create index records_trgm on public.source_records using gin((payload->>'body') gin_trgm_ops);
create index chat_chronology on public.messages(case_id,chat_key,ts,source_index,id);
create table public.evidence_reviews (
 id bigint generated always as identity primary key, case_id uuid not null references public.cases(id),
 ref text not null, label text not null default '' check(length(label)<=80),
 note text not null default '' check(length(note)<=6000),
 verdict text not null check(verdict in ('unreviewed','verified','disputed','needs context')),
 pinned boolean not null default false, actor uuid not null references auth.users(id), created_at timestamptz not null default now()
);
alter table public.evidence_reviews enable row level security;
revoke all on public.evidence_reviews from public,anon,authenticated;
grant select(case_id) on public.evidence_reviews to authenticated;
create policy member_read on public.evidence_reviews for select to authenticated using(casefile_private.my_role(case_id) is not null);
create index review_latest on public.evidence_reviews(case_id,ref,id desc);
create trigger protect_review before update or delete on public.evidence_reviews for each row execute function casefile_private.immutable();

create view casefile_private.evidence with (security_invoker=true) as
select m.case_id,'M'||m.id ref,m.id,m.message_id::text mid,m.sender_id sender,m.provenance->>'name' display,
 m.ts,m.text body,m.search,m.source_index idx,m.media_type media,m.file_name filename,m.source_id,
 c.id folder,c.name,c.category,c.status,c.account_key account,m.chat_key,m.order_certain certain
 from public.messages m join public.chats c on (c.case_id,c.chat_key)=(m.case_id,m.chat_key)
union all
select d.case_id,'D'||d.id,d.id,null,null,null,d.ts,d.payload->>'body',d.search,d.source_index,null,null,d.source_id,
 s.id,s.name,s.category,case when s.deleted_at is null then 'active' else 'trash' end,s.kind,null,true
 from public.source_records d join public.sources s on (s.case_id,s.id)=(d.case_id,d.source_id);
revoke all on casefile_private.evidence from public,anon,authenticated;

create function casefile_private.review(cid uuid,op text,p jsonb) returns jsonb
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
  update public.chats set status=bucket,category=left(trim(p->>'category'),80),
    deleted_at=case when bucket='trash' then now() end,updated_at=now() where case_id=cid and id=fid;
  if not found then
    update public.sources set category=left(trim(p->>'category'),80),deleted_at=case when bucket='trash' then now() end
     where case_id=cid and id=fid and kind in ('document','json','csv');
    if not found then raise exception 'Source unavailable';end if;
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
create function public.case_review(cid uuid,op text,p jsonb default '{}') returns jsonb language sql security invoker set search_path='' as $$
 select casefile_private.review(cid,op,p)
$$;
revoke all on function public.case_review(uuid,text,jsonb),casefile_private.review(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.case_review(uuid,text,jsonb),casefile_private.review(uuid,text,jsonb) to authenticated;
