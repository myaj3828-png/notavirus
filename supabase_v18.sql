-- 정말바이러스아닙니다 v18 — 초대 코드가 있어야 회원가입 (Supabase SQL 편집기에 통째로 붙여 넣고 Run)
-- v17 SQL(admins 표, is_admin 함수)을 먼저 실행해 둔 상태여야 해요.

-- 1) 초대 코드 표
create table if not exists public.invites (
  code        text primary key check (code ~ '^[A-Z0-9-]{6,20}$'),
  note        text not null default '' check (char_length(note) <= 60),
  created_at  timestamptz not null default now(),
  used_by     uuid,
  used_email  text,
  used_at     timestamptz
);
alter table public.invites enable row level security;

-- 운영자(admins)만 보고 · 만들고 · 지울 수 있어요
drop policy if exists "invites admin select" on public.invites;
drop policy if exists "invites admin insert" on public.invites;
drop policy if exists "invites admin delete" on public.invites;
create policy "invites admin select" on public.invites for select to authenticated using (public.is_admin());
create policy "invites admin insert" on public.invites for insert to authenticated with check (public.is_admin() and used_by is null and used_email is null);
create policy "invites admin delete" on public.invites for delete to authenticated using (public.is_admin() and used_by is null);

-- 2) 가입할 때 초대 코드 검사 (익명 가입은 막음)
create or replace function public.check_invite()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  c text;
  n int;
begin
  -- 계정 없이 쓰는 익명 가입(친구 기능용)도 이제 막아요
  if coalesce(new.is_anonymous, false) then
    raise exception 'invite_required';
  end if;
  c := upper(regexp_replace(coalesce(new.raw_user_meta_data->>'invite', ''), '\s', '', 'g'));
  if c = '' then
    raise exception 'invite_required';
  end if;
  update public.invites
     set used_by = new.id, used_email = new.email, used_at = now()
   where code = c and used_by is null;
  get diagnostics n = row_count;
  if n = 0 then
    raise exception 'invite_invalid';
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_invite on auth.users;
create trigger on_auth_user_invite
  before insert on auth.users
  for each row execute function public.check_invite();

-- 3) 한 계정을 같이 쓸 사람을 늘릴 때도 초대 코드 한 장
alter table public.invites add column if not exists used_name text;

-- 이 계정에 접속자(p:...)가 이미 있는지
create or replace function public.vault_has_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from vault where user_id = auth.uid() and part like 'p:%')
$$;
revoke all on function public.vault_has_member() from public, anon;
grant execute on function public.vault_has_member() to authenticated;

-- 기록 칸 규칙: 보기·고치기·지우기는 그대로, '새 접속자 칸 만들기'는 첫 사람만 바로 가능
drop policy if exists v_all on public.vault;
drop policy if exists v_sel on public.vault;
drop policy if exists v_upd on public.vault;
drop policy if exists v_del on public.vault;
drop policy if exists v_ins on public.vault;
create policy v_sel on public.vault for select to authenticated
  using (user_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);
create policy v_upd on public.vault for update to authenticated
  using (user_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false)
  with check (user_id = auth.uid());
create policy v_del on public.vault for delete to authenticated
  using (user_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);
create policy v_ins on public.vault for insert to authenticated
  with check (user_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
              and (part = 'shared' or not public.vault_has_member()));

-- 같이 쓸 사람 들어오기: 초대 코드를 쓰고 그 사람 칸을 만든다
create or replace function public.join_member(c text, pid text, nm text) returns void
language plpgsql security definer set search_path = public as $$
declare n int; em text;
begin
  if auth.uid() is null or coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then raise exception 'invite_required'; end if;
  if pid !~ '^[A-Za-z0-9_-]{1,40}$' then raise exception 'bad_pid'; end if;
  if exists (select 1 from vault where user_id = auth.uid() and part = 'p:' || pid) then return; end if;
  select email into em from auth.users where id = auth.uid();
  update invites set used_by = auth.uid(), used_email = em, used_name = left(coalesce(nm, ''), 20), used_at = now()
   where code = upper(regexp_replace(coalesce(c, ''), '\s', '', 'g')) and used_by is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'invite_invalid'; end if;
  insert into vault (user_id, part, data, rev) values (auth.uid(), 'p:' || pid, '{}'::jsonb, 1);
end $$;
revoke all on function public.join_member(text, text, text) from public, anon;
grant execute on function public.join_member(text, text, text) to authenticated;

notify pgrst, 'reload schema';
