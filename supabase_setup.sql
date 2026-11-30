-- 정말바이러스아닙니다 · 친구 기능 서버 설정
-- Supabase > SQL Editor 에 통째로 붙여 넣고 Run 누르기 (한 번만)

create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  code text unique not null,
  name text not null default '친구',
  lv int not null default 1,
  reb int not null default 0,
  day date,
  today_sec int not null default 0,
  week text,
  week_sec int not null default 0,
  goal_sec int not null default 0,
  team_goal_h int not null default 0,
  working boolean not null default false,
  rank_on boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.friends (
  owner uuid not null references public.profiles(id) on delete cascade,
  friend uuid not null references public.profiles(id) on delete cascade,
  primary key (owner, friend),
  check (owner <> friend)
);

alter table public.profiles enable row level security;
alter table public.friends enable row level security;

-- 내 정보는 나만 쓰기
drop policy if exists p_ins on public.profiles;
drop policy if exists p_upd on public.profiles;
drop policy if exists p_sel on public.profiles;
create policy p_ins on public.profiles for insert to authenticated with check (id = auth.uid());
create policy p_upd on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
-- 나와 내 친구 정보만 보기
create policy p_sel on public.profiles for select to authenticated using (
  id = auth.uid() or exists (select 1 from public.friends f where f.owner = auth.uid() and f.friend = profiles.id)
);

drop policy if exists f_sel on public.friends;
create policy f_sel on public.friends for select to authenticated using (owner = auth.uid());

-- 친구 코드로 서로 추가
create or replace function public.add_friend(c text) returns uuid
language plpgsql security definer set search_path = public as $$
declare t uuid;
begin
  select id into t from profiles where code = upper(trim(c));
  if t is null then raise exception 'nocode'; end if;
  if t = auth.uid() then raise exception 'self'; end if;
  insert into friends values (auth.uid(), t), (t, auth.uid()) on conflict do nothing;
  return t;
end $$;

-- 친구 끊기 (양쪽 다)
create or replace function public.remove_friend(t uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from friends where (owner = auth.uid() and friend = t) or (owner = t and friend = auth.uid());
end $$;

grant usage on schema public to authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select on public.friends to authenticated;
revoke all on public.profiles from anon;
revoke all on public.friends from anon;

revoke all on function public.add_friend(text) from public, anon;
revoke all on function public.remove_friend(uuid) from public, anon;
grant execute on function public.add_friend(text) to authenticated;
grant execute on function public.remove_friend(uuid) to authenticated;
