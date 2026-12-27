-- Log the explicit copy action before releasing the full original. Clipboard writes depend on device permission.
create function casefile_private.copy_message(cid uuid,op text,p jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare who uuid:=casefile_private.access(cid,false); target text:=p->>'ref'; body text;
begin
 if op is distinct from 'message' or target is null or target!~'^M[0-9]{1,18}$' then raise exception 'Invalid reference';end if;
 select m.text into body from public.messages m join public.chats c on (c.case_id,c.chat_key)=(m.case_id,m.chat_key)
  where m.case_id=cid and m.id=substr(target,2)::bigint and c.status='active';
 if not found then raise exception 'Message unavailable';end if;
 insert into public.audit_log(case_id,actor,action,entity,entity_id) values(cid,who,'reader_copy','message',target);
 return jsonb_build_object('text',body);
end $$;
create function public.case_copy(cid uuid,op text,p jsonb) returns jsonb language sql security invoker set search_path='' as $$
 select casefile_private.copy_message(cid,op,p)
$$;
revoke all on function casefile_private.copy_message(uuid,text,jsonb),public.case_copy(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function casefile_private.copy_message(uuid,text,jsonb),public.case_copy(uuid,text,jsonb) to authenticated;
