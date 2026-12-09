-- Class 306 only. All writes go through the authenticated Edge Function.
create table public.att306_accounts (
 id text primary key check (id = 'teacher' or id ~ '^306(0[1-9]|1[0-9])$'),
 role text not null check (role in ('teacher','student')),
 is_active boolean not null default true,
 full_name text not null default '' check (length(full_name)<=20),
 password_salt text not null, password_hash text not null,
 iterations integer not null default 600000 check(iterations>=100000),
 created_at timestamptz not null default now(),
 check ((id='teacher')=(role='teacher'))
);
create table public.att306_sessions (
 token_hash text primary key, account_id text not null references public.att306_accounts(id) on delete cascade,
 expires_at timestamptz not null, created_at timestamptz not null default now()
);
create index att306_sessions_account on public.att306_sessions(account_id);
create index att306_sessions_expiry on public.att306_sessions(expires_at);
create table public.att306_days (
 day date primary key, mode text not null check(mode in ('experience','blocked','closed')),
 reason text not null default ''
);
create table public.att306_form_data (
 student_id text primary key references public.att306_accounts(id),
 payload jsonb not null default '{}'::jsonb,
 revision integer not null default 0,
 updated_at timestamptz not null default now()
);
create table public.att306_records (
 student_id text not null references public.att306_accounts(id),
 day date not null references public.att306_days(day),
 status text not null check(status in ('experience','unexcused','present')),
 locked boolean not null default false,
 updated_by text not null references public.att306_accounts(id),
 updated_at timestamptz not null default now(),
 primary key(student_id,day)
);
create index att306_records_day on public.att306_records(day);
create index att306_records_updated_by on public.att306_records(updated_by);
create table public.att306_audit (
 id bigint generated always as identity primary key,
 actor_id text not null, student_id text not null, day date,
 action text not null, old_value jsonb, new_value jsonb,
 created_at timestamptz not null default now()
);
create index att306_audit_recent on public.att306_audit(created_at desc);
create table public.att306_login_attempts (
 id bigint generated always as identity primary key,
 account_id text not null, ip_hash text not null,
 created_at timestamptz not null default now()
);
create index att306_login_account_recent on public.att306_login_attempts(account_id,created_at);
create index att306_login_ip_recent on public.att306_login_attempts(ip_hash,created_at);

alter table public.att306_accounts enable row level security;
alter table public.att306_sessions enable row level security;
alter table public.att306_days enable row level security;
alter table public.att306_form_data enable row level security;
alter table public.att306_records enable row level security;
alter table public.att306_audit enable row level security;
alter table public.att306_login_attempts enable row level security;
revoke all on public.att306_accounts,public.att306_sessions,public.att306_days,
 public.att306_form_data,public.att306_records,public.att306_audit,public.att306_login_attempts from anon,authenticated;
grant all on public.att306_accounts,public.att306_sessions,public.att306_days,
 public.att306_form_data,public.att306_records,public.att306_audit,public.att306_login_attempts to service_role;
grant usage,select on sequence public.att306_audit_id_seq,public.att306_login_attempts_id_seq to service_role;

insert into public.att306_days(day,mode,reason)
select d::date,
 case
 when d::date in ('2026-12-08','2026-12-09','2026-12-10','2026-12-14','2026-12-15','2026-12-16','2026-12-17','2026-12-18','2026-12-21','2026-12-22','2026-12-23','2026-12-24','2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-29','2027-02-01','2027-02-02','2027-02-03') then 'experience'
 when d::date in ('2026-12-01','2026-12-02','2026-12-03','2026-12-04','2026-12-07','2026-12-11','2027-02-04') then 'blocked'
 else 'closed' end,
 case
 when d::date between '2026-12-01' and '2026-12-04' then '기말고사 성적처리'
 when d::date='2026-12-07' then '학교 프로그램'
 when d::date='2026-12-11' then '수능성적표 배부 · 필수 등교'
 when d::date='2027-02-04' then '졸업식 · 필수 등교'
 when d::date='2026-11-30' then '재량휴업일'
 when d::date='2026-12-25' then '성탄절'
 when d::date='2027-01-01' then '새해 첫날'
 when extract(isodow from d) in (6,7) then '주말'
 when d::date between '2027-01-02' and '2027-01-28' then '안내 대상 외'
 else '체험학습 가능' end
from generate_series('2026-11-30'::date,'2027-02-04'::date,'1 day') d;

create function public.att306_save_selection(p_actor text,p_student text,p_days jsonb,p_payload jsonb,p_name text,p_revision integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.att306_accounts; current_rev integer; item record; r record; target_day date; result_status text;
begin
 select * into a from public.att306_accounts where id=p_actor;
 if a.id is null or (a.role<>'teacher' and a.id<>p_student) then raise exception '접근 권한이 없습니다.'; end if;
 if p_student !~ '^306(0[1-9]|1[0-9])$' or jsonb_typeof(p_days)<>'array' or jsonb_array_length(p_days)>27 then raise exception '잘못된 신청입니다.'; end if;
 if length(trim(p_name))<1 or length(p_name)>20 or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>20000 then raise exception '이름 또는 신청 내용을 확인해 주세요.'; end if;
 select revision into current_rev from public.att306_form_data where student_id=p_student for update;
 if current_rev is null or current_rev<>p_revision then raise exception 'CONFLICT: 다른 곳에서 변경되었습니다. 새로고침 후 다시 저장해 주세요.'; end if;
 for item in select value from jsonb_array_elements_text(p_days) loop
  if item.value !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' then raise exception '날짜 형식이 올바르지 않습니다.'; end if;
  target_day:=item.value::date;
  if not exists(select 1 from public.att306_days where day=target_day and mode<>'closed') then raise exception '수업이 없는 날짜는 선택할 수 없습니다.'; end if;
 end loop;
 update public.att306_accounts set full_name=trim(p_name) where id=p_student;
 for r in select * from public.att306_records where student_id=p_student and not locked and not (p_days ? day::text) loop
  insert into public.att306_audit(actor_id,student_id,day,action,old_value) values(p_actor,p_student,r.day,'선택 해제',to_jsonb(r));
  delete from public.att306_records where student_id=p_student and day=r.day;
 end loop;
 for item in select distinct value from jsonb_array_elements_text(p_days) loop
  target_day:=item.value::date;
  if exists(select 1 from public.att306_records where student_id=p_student and day=target_day and locked) then continue; end if;
  select case when mode='experience' then 'experience' else 'unexcused' end into result_status from public.att306_days where day=target_day;
  select * into r from public.att306_records where student_id=p_student and day=target_day;
  if r.status is distinct from result_status then
   insert into public.att306_audit(actor_id,student_id,day,action,old_value,new_value)
   values(p_actor,p_student,target_day,'일정 저장',case when r.student_id is not null then to_jsonb(r) else null end,jsonb_build_object('status',result_status));
  end if;
  insert into public.att306_records(student_id,day,status,updated_by) values(p_student,target_day,result_status,p_actor)
  on conflict(student_id,day) do update set status=excluded.status,updated_by=p_actor,updated_at=now();
 end loop;
 update public.att306_form_data set payload=p_payload,revision=revision+1,updated_at=now() where student_id=p_student;
 return jsonb_build_object('revision',current_rev+1);
end $$;
revoke all on function public.att306_save_selection(text,text,jsonb,jsonb,text,integer) from public,anon,authenticated;
grant execute on function public.att306_save_selection(text,text,jsonb,jsonb,text,integer) to service_role;

create function public.att306_teacher_mark(p_actor text,p_student text,p_day date,p_status text,p_locked boolean)
returns void language plpgsql security invoker set search_path='' as $$
declare before_value jsonb;
begin
 if not exists(select 1 from public.att306_accounts where id=p_actor and role='teacher') then raise exception '교사 권한이 필요합니다.'; end if;
 if not exists(select 1 from public.att306_accounts where id=p_student and role='student') then raise exception '학생을 확인해 주세요.'; end if;
 if not exists(select 1 from public.att306_days where day=p_day and mode<>'closed') then raise exception '수업 날짜를 확인해 주세요.'; end if;
 if p_status not in ('experience','unexcused','present','empty') then raise exception '출결 상태를 확인해 주세요.'; end if;
 perform 1 from public.att306_form_data where student_id=p_student for update;
 select to_jsonb(r) into before_value from public.att306_records r where student_id=p_student and day=p_day;
 if p_status='empty' then delete from public.att306_records where student_id=p_student and day=p_day;
 else
  insert into public.att306_records(student_id,day,status,locked,updated_by) values(p_student,p_day,p_status,p_locked,p_actor)
  on conflict(student_id,day) do update set status=excluded.status,locked=excluded.locked,updated_by=p_actor,updated_at=now();
 end if;
 update public.att306_form_data set revision=revision+1,updated_at=now() where student_id=p_student;
 insert into public.att306_audit(actor_id,student_id,day,action,old_value,new_value)
 values(p_actor,p_student,p_day,'교사 수정',before_value,jsonb_build_object('status',p_status,'locked',p_locked));
end $$;
revoke all on function public.att306_teacher_mark(text,text,date,text,boolean) from public,anon,authenticated;
grant execute on function public.att306_teacher_mark(text,text,date,text,boolean) to service_role;

create function public.att306_login_allowed(p_account text,p_ip text)
returns boolean language sql security invoker set search_path='' as $$
 select (select count(*) from public.att306_login_attempts where account_id=p_account and created_at>now()-interval '15 minutes')<5
 and (select count(*) from public.att306_login_attempts where ip_hash=p_ip and created_at>now()-interval '15 minutes')<50
$$;
revoke all on function public.att306_login_allowed(text,text) from public,anon,authenticated;
grant execute on function public.att306_login_allowed(text,text) to service_role;
