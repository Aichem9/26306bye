-- Teacher-only bulk confirmation. Existing records are never overwritten.
create function public.att306_bulk_present(p_actor text,p_day date,p_locked boolean default true)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare batch_id uuid:=gen_random_uuid(); s record; inserted public.att306_records; changed integer:=0;
begin
 if not exists(select 1 from public.att306_accounts where id=p_actor and role='teacher' and is_active) then raise exception '교사 권한이 필요합니다.'; end if;
 if not exists(select 1 from public.att306_days where day=p_day and mode<>'closed') then raise exception '수업 날짜를 확인해 주세요.'; end if;
 -- Same lock order as student/individual teacher saves, so concurrent requests serialize.
 perform 1 from public.att306_form_data order by student_id for update;
 for s in select id from public.att306_accounts where role='student' and is_active order by id loop
  insert into public.att306_records(student_id,day,status,locked,updated_by)
  values(s.id,p_day,'present',p_locked,p_actor)
  on conflict(student_id,day) do nothing returning * into inserted;
  if found then
   changed:=changed+1;
   update public.att306_form_data set revision=revision+1,updated_at=now() where student_id=s.id;
   insert into public.att306_audit(actor_id,student_id,day,action,new_value)
   values(p_actor,s.id,p_day,'일괄 등교 확인',to_jsonb(inserted)||jsonb_build_object('batch_id',batch_id));
  end if;
 end loop;
 return jsonb_build_object('batchId',batch_id,'changedCount',changed,'day',p_day);
end $$;
revoke all on function public.att306_bulk_present(text,date,boolean) from public,anon,authenticated;
grant execute on function public.att306_bulk_present(text,date,boolean) to service_role;

create function public.att306_undo_bulk_present(p_actor text,p_batch uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare a record; before_value jsonb; changed integer:=0;
begin
 if not exists(select 1 from public.att306_accounts where id=p_actor and role='teacher') then raise exception '교사 권한이 필요합니다.'; end if;
 perform 1 from public.att306_form_data order by student_id for update;
 for a in select * from public.att306_audit
  where actor_id=p_actor and action='일괄 등교 확인' and new_value->>'batch_id'=p_batch::text order by student_id
 loop
  -- Undo only the row created by this batch, if no later edit has changed it.
  select to_jsonb(r) into before_value from public.att306_records r
  where r.student_id=a.student_id and r.day=a.day and r.status='present'
  and r.updated_by=p_actor and r.updated_at=(a.new_value->>'updated_at')::timestamptz
  and r.locked=(a.new_value->>'locked')::boolean for update;
  if found then
   delete from public.att306_records where student_id=a.student_id and day=a.day;
   update public.att306_form_data set revision=revision+1,updated_at=now() where student_id=a.student_id;
   insert into public.att306_audit(actor_id,student_id,day,action,old_value,new_value)
   values(p_actor,a.student_id,a.day,'일괄 등교 취소',before_value,jsonb_build_object('batch_id',p_batch));
   changed:=changed+1;
  end if;
 end loop;
 return jsonb_build_object('restoredCount',changed,'batchId',p_batch);
end $$;
revoke all on function public.att306_undo_bulk_present(text,uuid) from public,anon,authenticated;
grant execute on function public.att306_undo_bulk_present(text,uuid) to service_role;
