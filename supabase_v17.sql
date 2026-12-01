-- 정말바이러스아닙니다 v17 · 친구 코드를 계정에 묶기 + 의견함
-- Supabase > SQL Editor 에 통째로 붙여 넣고 Run (한 번만, 다시 실행해도 괜찮아요)

-- 1) 친구 프로필에 '주인' 칸 (계정이 친구 프로필을 가질 수 있게)
alter table public.profiles add column if not exists owner uuid;
update public.profiles set owner = id where owner is null;
alter table public.profiles alter column owner set default auth.uid();
alter table public.profiles alter column owner set not null;
alter table public.profiles drop constraint if exists profiles_id_fkey;
alter table public.profiles drop constraint if exists profiles_owner_fkey;
alter table public.profiles add constraint profiles_owner_fkey foreign key (owner) references auth.users(id) on delete cascade;
create index if not exists profiles_owner_idx on public.profiles (owner);

create or replace function public.my_profiles() returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from profiles where owner = auth.uid()
$$;
revoke all on function public.my_profiles() from public, anon;
grant execute on function public.my_profiles() to authenticated;

drop policy if exists p_ins on public.profiles;
drop policy if exists p_upd on public.profiles;
drop policy if exists p_sel on public.profiles;
create policy p_ins on public.profiles for insert to authenticated with check (owner = auth.uid());
create policy p_upd on public.profiles for update to authenticated using (owner = auth.uid()) with check (owner = auth.uid());
create policy p_sel on public.profiles for select to authenticated using (
  owner = auth.uid() or exists (select 1 from public.friends f where f.owner in (select public.my_profiles()) and f.friend = profiles.id)
);

drop policy if exists f_sel on public.friends;
create policy f_sel on public.friends for select to authenticated using (owner in (select public.my_profiles()));

-- 내 프로필(me)로 친구 추가 / 끊기
create or replace function public.add_friend2(c text, me uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare t uuid;
begin
  if not exists (select 1 from profiles where id = me and owner = auth.uid()) then raise exception 'notmine'; end if;
  select id into t from profiles where code = upper(trim(c));
  if t is null then raise exception 'nocode'; end if;
  if t = me then raise exception 'self'; end if;
  insert into friends values (me, t), (t, me) on conflict do nothing;
  return t;
end $$;
create or replace function public.remove_friend2(t uuid, me uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from profiles where id = me and owner = auth.uid()) then raise exception 'notmine'; end if;
  delete from friends where (owner = me and friend = t) or (owner = t and friend = me);
end $$;
-- 이 컴퓨터의 친구 프로필을 계정에 넘기기
create or replace function public.give_profile(target uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update profiles set owner = target where id = auth.uid() and owner = auth.uid();
end $$;
revoke all on function public.add_friend2(text, uuid) from public, anon;
revoke all on function public.remove_friend2(uuid, uuid) from public, anon;
revoke all on function public.give_profile(uuid) from public, anon;
grant execute on function public.add_friend2(text, uuid) to authenticated;
grant execute on function public.remove_friend2(uuid, uuid) to authenticated;
grant execute on function public.give_profile(uuid) to authenticated;

-- 응원도 계정 프로필로 주고받기
drop policy if exists k_ins on public.pokes;
drop policy if exists k_sel on public.pokes;
drop policy if exists k_del on public.pokes;
create policy k_ins on public.pokes for insert to authenticated with check (
  from_id in (select public.my_profiles()) and exists (select 1 from public.friends f where f.owner = from_id and f.friend = to_id)
);
create policy k_sel on public.pokes for select to authenticated using (to_id in (select public.my_profiles()));
create policy k_del on public.pokes for delete to authenticated using (to_id in (select public.my_profiles()));

-- 2) 의견함 (보내기만 되고, 읽는 건 Supabase 대시보드 Table Editor > feedback)
create table if not exists public.feedback (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_id uuid not null default auth.uid(),
  kind text not null default 'etc' check (kind in ('bug', 'idea', 'wish', 'etc')),
  body text not null check (length(body) between 1 and 2000),
  contact text check (contact is null or length(contact) <= 100),
  name text check (name is null or length(name) <= 20),
  app_v int
);
alter table public.feedback enable row level security;
drop policy if exists fb_ins on public.feedback;
create policy fb_ins on public.feedback for insert to authenticated with check (user_id = auth.uid());
grant insert on public.feedback to authenticated;
revoke all on public.feedback from anon;

create or replace function public.feedback_slow() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from feedback where user_id = new.user_id and created_at > now() - interval '10 minutes') >= 5 then
    raise exception 'too many';
  end if;
  return new;
end $$;
drop trigger if exists feedback_slow on public.feedback;
create trigger feedback_slow before insert on public.feedback for each row execute function public.feedback_slow();

-- 3) 받은 의견을 프로그램 안에서 보기 (관리자 = 서버 주인 계정만)
alter table public.feedback add column if not exists done boolean not null default false;
create table if not exists public.admins (user_id uuid primary key references auth.users on delete cascade);
alter table public.admins enable row level security;
drop policy if exists ad_sel on public.admins;
create policy ad_sel on public.admins for select to authenticated using (user_id = auth.uid());
grant select on public.admins to authenticated;
revoke all on public.admins from anon;
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from admins where user_id = auth.uid())
$$;
grant execute on function public.is_admin() to authenticated;
drop policy if exists fb_sel on public.feedback;
drop policy if exists fb_upd on public.feedback;
drop policy if exists fb_del on public.feedback;
create policy fb_sel on public.feedback for select to authenticated using (public.is_admin());
create policy fb_upd on public.feedback for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy fb_del on public.feedback for delete to authenticated using (public.is_admin());
grant select, update, delete on public.feedback to authenticated;

-- ★ 아래 줄의 이메일을 '내 계정 이메일'로 바꾸고 실행하세요 (나만 의견을 볼 수 있게)
insert into public.admins (user_id) select id from auth.users where email = '내이메일@여기에.com' on conflict do nothing;

notify pgrst, 'reload schema';
