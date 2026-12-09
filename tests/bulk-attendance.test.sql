-- All mutations are rolled back. Safe to verify against the existing roster.
begin;
do $$
declare baseline jsonb; after_undo jsonb; n integer; b jsonb; b2 jsonb; undone jsonb; changed_student text;
begin
 select coalesce(jsonb_agg(to_jsonb(r) order by student_id,day),'[]'::jsonb) into baseline from public.att306_records r;
 select count(*) into n from public.att306_accounts a where role='student' and is_active and not exists(select 1 from public.att306_records r where r.student_id=a.id and r.day='2026-12-08');
 b:=public.att306_bulk_present('teacher','2026-12-08',true);
 if (b->>'changedCount')::integer<>n then raise exception 'Bulk count mismatch'; end if;
 if exists(select 1 from public.att306_records r where r.day='2026-12-08' and r.status='present' and not r.locked) then raise exception 'New confirmation must lock'; end if;
 b2:=public.att306_bulk_present('teacher','2026-12-08',true);
 if (b2->>'changedCount')::integer<>0 then raise exception 'Repeat operation must not overwrite existing records'; end if;
 undone:=public.att306_undo_bulk_present('teacher',(b->>'batchId')::uuid);
 if (undone->>'restoredCount')::integer<>n then raise exception 'Undo count mismatch'; end if;
 select coalesce(jsonb_agg(to_jsonb(r) order by student_id,day),'[]'::jsonb) into after_undo from public.att306_records r;
 if after_undo<>baseline then raise exception 'Existing student attendance changed'; end if;
 if n>0 then
  b:=public.att306_bulk_present('teacher','2026-12-08',true);
  select student_id into changed_student from public.att306_audit where new_value->>'batch_id'=b->>'batchId' and action='일괄 등교 확인' order by student_id limit 1;
  perform public.att306_teacher_mark('teacher',changed_student,'2026-12-08','unexcused',true);
  undone:=public.att306_undo_bulk_present('teacher',(b->>'batchId')::uuid);
  if (undone->>'restoredCount')::integer<>n-1 then raise exception 'Undo must skip later edits'; end if;
  if not exists(select 1 from public.att306_records where student_id=changed_student and day='2026-12-08' and status='unexcused') then raise exception 'Later edit lost'; end if;
 end if;
 begin
  perform public.att306_bulk_present('30601','2026-12-08',true);
  raise exception 'Student must not bulk-confirm';
 exception when raise_exception then
  if sqlerrm<>'교사 권한이 필요합니다.' then raise; end if;
 end;
 begin
  perform public.att306_bulk_present('teacher','2026-12-25',true);
  raise exception 'Closed date must not be allowed';
 exception when raise_exception then
  if sqlerrm<>'수업 날짜를 확인해 주세요.' then raise; end if;
 end;
end $$;
rollback;
