-- Verification only: every test change is rolled back.
begin;
do $$
declare inactive_id text; n integer; baseline jsonb; restored jsonb; b jsonb;
begin
 select id into inactive_id from public.att306_accounts where role='student' and not is_active order by id limit 1;
 if inactive_id is null then raise exception 'Inactive account fixture missing'; end if;
 select coalesce(jsonb_agg(to_jsonb(r) order by student_id,day),'[]'::jsonb) into baseline from public.att306_records r;
 begin
  perform public.att306_teacher_mark('teacher',inactive_id,'2026-12-08','present',true);
  raise exception 'Inactive roster write should have failed';
 exception when raise_exception then
  if sqlerrm not in ('현재 재적 학생이 아닙니다.','학생을 확인해 주세요.') then raise; end if;
 end;
 select count(*) into n from public.att306_accounts a where a.role='student' and a.is_active and not exists(select 1 from public.att306_records r where r.student_id=a.id and r.day='2026-12-08');
 b:=public.att306_bulk_present('teacher','2026-12-08',true);
 if (b->>'changedCount')::integer<>n then raise exception 'Bulk count includes inactive students'; end if;
 perform public.att306_undo_bulk_present('teacher',(b->>'batchId')::uuid);
 select coalesce(jsonb_agg(to_jsonb(r) order by student_id,day),'[]'::jsonb) into restored from public.att306_records r;
 if restored<>baseline then raise exception 'Existing attendance changed'; end if;
end $$;
rollback;
