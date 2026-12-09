-- Roster status is kept in the database, never embedded in public source.
alter table public.att306_accounts add column if not exists is_active boolean not null default true;
create or replace function public.att306_check_active_record()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select 1 from public.att306_accounts where id=new.student_id and role='student' and is_active) then raise exception '현재 재적 학생이 아닙니다.'; end if;
 if not exists(select 1 from public.att306_accounts where id=new.updated_by and is_active) then raise exception '접근 권한이 없습니다.'; end if;
 return new;
end $$;
revoke all on function public.att306_check_active_record() from public,anon,authenticated;
grant execute on function public.att306_check_active_record() to service_role;
create trigger att306_active_record_guard before insert or update on public.att306_records
for each row execute function public.att306_check_active_record();
