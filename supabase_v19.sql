-- 정말바이러스아닙니다 v19 · 교환일기 (Supabase SQL 편집기에 통째로 붙여 넣고 Run)
-- v17 · v18 SQL 을 먼저 실행해 둔 상태여야 해요. 다시 실행해도 괜찮아요.

-- 1) 교환일기 그룹 · 멤버 · 초대
create table if not exists public.dx_groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null default '교환일기' check (char_length(name) between 1 and 30),
  owner       uuid not null references public.profiles(id) on delete cascade,
  created_at  timestamptz not null default now()
);
create table if not exists public.dx_members (
  group_id    uuid not null references public.dx_groups(id) on delete cascade,
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  color       text not null default '#e8b500' check (color ~ '^#[0-9a-fA-F]{6}$'),
  joined_at   timestamptz not null default now(),
  primary key (group_id, profile_id)
);
create table if not exists public.dx_invites (
  group_id     uuid not null references public.dx_groups(id) on delete cascade,
  to_profile   uuid not null references public.profiles(id) on delete cascade,
  from_profile uuid not null references public.profiles(id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (group_id, to_profile)
);
-- 2) 일기 (그룹 친구들이 볼 수 있게 올려 둔 사본) · 코멘트 · 친구가 붙인 스티커
create table if not exists public.dx_entries (
  id          text primary key check (char_length(id) <= 40),
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  day         date not null,
  title       text not null default '' check (char_length(title) <= 80),
  pages       jsonb not null default '[]'::jsonb check (pg_column_size(pages) < 200000),
  updated_at  timestamptz not null default now()
);
create index if not exists dx_entries_day_idx on public.dx_entries (day, profile_id);
create table if not exists public.dx_comments (
  id          uuid primary key default gen_random_uuid(),
  entry_id    text not null references public.dx_entries(id) on delete cascade,
  author      uuid not null references public.profiles(id) on delete cascade,
  body        text not null check (char_length(body) between 1 and 300),
  created_at  timestamptz not null default now()
);
create index if not exists dx_comments_entry_idx on public.dx_comments (entry_id);
create table if not exists public.dx_stickers (
  id          uuid primary key default gen_random_uuid(),
  entry_id    text not null references public.dx_entries(id) on delete cascade,
  page        int not null default 0 check (page between 0 and 99),
  author      uuid not null references public.profiles(id) on delete cascade,
  item        jsonb not null check (pg_column_size(item) < 2000),
  created_at  timestamptz not null default now()
);
create index if not exists dx_stickers_entry_idx on public.dx_stickers (entry_id);

alter table public.dx_groups enable row level security;
alter table public.dx_members enable row level security;
alter table public.dx_invites enable row level security;
alter table public.dx_entries enable row level security;
alter table public.dx_comments enable row level security;
alter table public.dx_stickers enable row level security;

-- 도우미: 내 그룹 · 같은 그룹 친구
create or replace function public.dx_my_groups() returns setof uuid
language sql stable security definer set search_path = public as $$
  select group_id from dx_members where profile_id in (select id from profiles where owner = auth.uid())
$$;
create or replace function public.dx_mates() returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct profile_id from dx_members where group_id in (select public.dx_my_groups())
$$;
create or replace function public.dx_can_see(e text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from dx_entries x where x.id = e and x.profile_id in (select public.dx_mates()))
$$;
revoke all on function public.dx_my_groups() from public, anon;
revoke all on function public.dx_mates() from public, anon;
revoke all on function public.dx_can_see(text) from public, anon;
grant execute on function public.dx_my_groups() to authenticated;
grant execute on function public.dx_mates() to authenticated;
grant execute on function public.dx_can_see(text) to authenticated;

-- 같은 그룹 친구의 프로필(이름 · 사진)도 보이게
drop policy if exists p_sel_dx on public.profiles;
create policy p_sel_dx on public.profiles for select to authenticated
  using (id in (select public.dx_mates()) or id in (select from_profile from public.dx_invites where to_profile in (select public.my_profiles())));

drop policy if exists dxg_sel on public.dx_groups;
drop policy if exists dxg_upd on public.dx_groups;
drop policy if exists dxg_del on public.dx_groups;
create policy dxg_sel on public.dx_groups for select to authenticated
  using (id in (select public.dx_my_groups()) or id in (select group_id from public.dx_invites where to_profile in (select public.my_profiles())));
create policy dxg_upd on public.dx_groups for update to authenticated
  using (owner in (select public.my_profiles())) with check (owner in (select public.my_profiles()));
create policy dxg_del on public.dx_groups for delete to authenticated
  using (owner in (select public.my_profiles()));

drop policy if exists dxm_sel on public.dx_members;
drop policy if exists dxm_upd on public.dx_members;
drop policy if exists dxm_del on public.dx_members;
create policy dxm_sel on public.dx_members for select to authenticated
  using (group_id in (select public.dx_my_groups()));
create policy dxm_upd on public.dx_members for update to authenticated
  using (profile_id in (select public.my_profiles())) with check (profile_id in (select public.my_profiles()));
create policy dxm_del on public.dx_members for delete to authenticated
  using (profile_id in (select public.my_profiles())
         or group_id in (select id from public.dx_groups where owner in (select public.my_profiles())));

drop policy if exists dxi_sel on public.dx_invites;
drop policy if exists dxi_ins on public.dx_invites;
drop policy if exists dxi_del on public.dx_invites;
create policy dxi_sel on public.dx_invites for select to authenticated
  using (to_profile in (select public.my_profiles()) or from_profile in (select public.my_profiles()));
create policy dxi_ins on public.dx_invites for insert to authenticated
  with check (from_profile in (select public.my_profiles())
              and group_id in (select public.dx_my_groups())
              and exists (select 1 from public.friends f where f.owner = from_profile and f.friend = to_profile)
              and to_profile not in (select profile_id from public.dx_members m where m.group_id = dx_invites.group_id));
create policy dxi_del on public.dx_invites for delete to authenticated
  using (to_profile in (select public.my_profiles()) or from_profile in (select public.my_profiles()));

drop policy if exists dxe_sel on public.dx_entries;
drop policy if exists dxe_ins on public.dx_entries;
drop policy if exists dxe_upd on public.dx_entries;
drop policy if exists dxe_del on public.dx_entries;
create policy dxe_sel on public.dx_entries for select to authenticated
  using (profile_id in (select public.my_profiles()) or profile_id in (select public.dx_mates()));
create policy dxe_ins on public.dx_entries for insert to authenticated
  with check (profile_id in (select public.my_profiles()));
create policy dxe_upd on public.dx_entries for update to authenticated
  using (profile_id in (select public.my_profiles())) with check (profile_id in (select public.my_profiles()));
create policy dxe_del on public.dx_entries for delete to authenticated
  using (profile_id in (select public.my_profiles()));

drop policy if exists dxc_sel on public.dx_comments;
drop policy if exists dxc_ins on public.dx_comments;
drop policy if exists dxc_del on public.dx_comments;
create policy dxc_sel on public.dx_comments for select to authenticated
  using (public.dx_can_see(entry_id) or entry_id in (select id from public.dx_entries where profile_id in (select public.my_profiles())));
create policy dxc_ins on public.dx_comments for insert to authenticated
  with check (author in (select public.my_profiles()) and public.dx_can_see(entry_id));
create policy dxc_del on public.dx_comments for delete to authenticated
  using (author in (select public.my_profiles())
         or entry_id in (select id from public.dx_entries where profile_id in (select public.my_profiles())));

drop policy if exists dxs_sel on public.dx_stickers;
drop policy if exists dxs_ins on public.dx_stickers;
drop policy if exists dxs_upd on public.dx_stickers;
drop policy if exists dxs_del on public.dx_stickers;
create policy dxs_sel on public.dx_stickers for select to authenticated
  using (public.dx_can_see(entry_id) or entry_id in (select id from public.dx_entries where profile_id in (select public.my_profiles())));
create policy dxs_ins on public.dx_stickers for insert to authenticated
  with check (author in (select public.my_profiles()) and public.dx_can_see(entry_id));
create policy dxs_upd on public.dx_stickers for update to authenticated
  using (author in (select public.my_profiles())) with check (author in (select public.my_profiles()));
create policy dxs_del on public.dx_stickers for delete to authenticated
  using (author in (select public.my_profiles())
         or entry_id in (select id from public.dx_entries where profile_id in (select public.my_profiles())));

-- 3) 그룹 만들기 · 초대 수락
create or replace function public.dx_create(nm text, me uuid, col text) returns uuid
language plpgsql security definer set search_path = public as $$
declare g uuid;
begin
  if not exists (select 1 from profiles where id = me and owner = auth.uid()) then raise exception 'notmine'; end if;
  if (select count(*) from dx_members where profile_id = me) >= 10 then raise exception 'too_many'; end if;
  insert into dx_groups (name, owner) values (left(coalesce(nullif(trim(nm), ''), '교환일기'), 30), me) returning id into g;
  insert into dx_members (group_id, profile_id, color) values (g, me, coalesce(col, '#e8b500'));
  return g;
end $$;
create or replace function public.dx_accept(g uuid, me uuid, col text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from profiles where id = me and owner = auth.uid()) then raise exception 'notmine'; end if;
  if not exists (select 1 from dx_invites where group_id = g and to_profile = me) then raise exception 'noinvite'; end if;
  if (select count(*) from dx_members where group_id = g) >= 12 then raise exception 'full'; end if;
  insert into dx_members (group_id, profile_id, color) values (g, me, coalesce(col, '#3a7bd5')) on conflict do nothing;
  delete from dx_invites where group_id = g and to_profile = me;
end $$;
revoke all on function public.dx_create(text, uuid, text) from public, anon;
revoke all on function public.dx_accept(uuid, uuid, text) from public, anon;
grant execute on function public.dx_create(text, uuid, text) to authenticated;
grant execute on function public.dx_accept(uuid, uuid, text) to authenticated;

grant select, insert, update, delete on public.dx_groups, public.dx_members, public.dx_invites, public.dx_entries, public.dx_comments, public.dx_stickers to authenticated;
revoke all on public.dx_groups, public.dx_members, public.dx_invites, public.dx_entries, public.dx_comments, public.dx_stickers from anon;

notify pgrst, 'reload schema';
