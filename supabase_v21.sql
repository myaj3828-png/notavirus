-- 정말바이러스아닙니다 v21 · 채팅 (1:1 · 그룹) · 친구 집 놀러 가기 (Supabase SQL 편집기에 통째로 붙여 넣고 Run)
-- v17 ~ v19 SQL 을 먼저 실행해 둔 상태여야 해요. 다시 실행해도 괜찮아요.

-- 1) 대화방 · 멤버 · 메시지
create table if not exists public.ch_rooms (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('dm','group')),
  name        text check (name is null or char_length(name) between 1 and 30),
  owner       uuid references public.profiles(id) on delete set null,
  dm_key      text unique,
  created_at  timestamptz not null default now()
);
create table if not exists public.ch_members (
  room_id     uuid not null references public.ch_rooms(id) on delete cascade,
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  joined_at   timestamptz not null default now(),
  primary key (room_id, profile_id)
);
create index if not exists ch_members_profile_idx on public.ch_members (profile_id);
create table if not exists public.ch_messages (
  id          bigint generated always as identity primary key,
  room_id     uuid not null references public.ch_rooms(id) on delete cascade,
  author      uuid not null references public.profiles(id) on delete cascade,
  body        text not null check (char_length(body) between 0 and 1000),
  created_at  timestamptz not null default now()
);
alter table public.ch_messages add column if not exists quote jsonb check (quote is null or pg_column_size(quote) < 600);
alter table public.ch_messages add column if not exists del boolean not null default false;
create index if not exists ch_messages_room_idx on public.ch_messages (room_id, id desc);

alter table public.ch_rooms enable row level security;
alter table public.ch_members enable row level security;
alter table public.ch_messages enable row level security;

-- 2) 도우미: 내 대화방 · 같은 방 사람
create or replace function public.ch_my_rooms() returns setof uuid
language sql stable security definer set search_path = public as $$
  select room_id from ch_members where profile_id in (select id from profiles where owner = auth.uid())
$$;
create or replace function public.ch_mates() returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct profile_id from ch_members where room_id in (select public.ch_my_rooms())
$$;
revoke all on function public.ch_my_rooms() from public, anon;
revoke all on function public.ch_mates() from public, anon;
grant execute on function public.ch_my_rooms() to authenticated;
grant execute on function public.ch_mates() to authenticated;

-- 같은 대화방 사람의 프로필(이름 · 사진)도 보이게
drop policy if exists p_sel_ch on public.profiles;
create policy p_sel_ch on public.profiles for select to authenticated
  using (id in (select public.ch_mates()));

drop policy if exists chr_sel on public.ch_rooms;
drop policy if exists chr_upd on public.ch_rooms;
create policy chr_sel on public.ch_rooms for select to authenticated
  using (id in (select public.ch_my_rooms()));
create policy chr_upd on public.ch_rooms for update to authenticated
  using (kind = 'group' and owner in (select public.my_profiles()))
  with check (kind = 'group' and owner in (select public.my_profiles()));

drop policy if exists chm_sel on public.ch_members;
drop policy if exists chm_del on public.ch_members;
create policy chm_sel on public.ch_members for select to authenticated
  using (room_id in (select public.ch_my_rooms()));
create policy chm_del on public.ch_members for delete to authenticated
  using (profile_id in (select public.my_profiles())
         or room_id in (select id from public.ch_rooms where kind = 'group' and owner in (select public.my_profiles())));

drop policy if exists chx_sel on public.ch_messages;
drop policy if exists chx_ins on public.ch_messages;
drop policy if exists chx_del on public.ch_messages;
create policy chx_sel on public.ch_messages for select to authenticated
  using (room_id in (select public.ch_my_rooms()));
create policy chx_ins on public.ch_messages for insert to authenticated
  with check (author in (select public.my_profiles()) and del = false and char_length(body) >= 1
              and exists (select 1 from public.ch_members m where m.room_id = ch_messages.room_id and m.profile_id = ch_messages.author));
create policy chx_del on public.ch_messages for delete to authenticated
  using (author in (select public.my_profiles()));

-- 3) 1:1 방 열기 (친구끼리만, 이미 있으면 그 방)
create or replace function public.ch_dm(me uuid, other uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare k text; r uuid;
begin
  if me not in (select public.my_profiles()) then raise exception 'not yours'; end if;
  if not exists (select 1 from friends f where f.owner = me and f.friend = other) then raise exception 'not friend'; end if;
  k := least(me::text, other::text) || ':' || greatest(me::text, other::text);
  insert into ch_rooms(kind, dm_key) values ('dm', k) on conflict (dm_key) do nothing;
  select id into r from ch_rooms where dm_key = k;
  insert into ch_members(room_id, profile_id) values (r, me), (r, other) on conflict do nothing;
  return r;
end $$;

-- 4) 그룹 만들기 · 초대 (내 친구만 넣을 수 있어요)
create or replace function public.ch_group(nm text, me uuid, ids uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare r uuid;
begin
  if me not in (select public.my_profiles()) then raise exception 'not yours'; end if;
  insert into ch_rooms(kind, name, owner) values ('group', left(coalesce(nullif(trim(nm), ''), '그룹 채팅'), 30), me) returning id into r;
  insert into ch_members(room_id, profile_id) values (r, me);
  insert into ch_members(room_id, profile_id)
    select r, f.friend from friends f where f.owner = me and f.friend = any(ids) on conflict do nothing;
  return r;
end $$;
create or replace function public.ch_add(room uuid, me uuid, ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if me not in (select public.my_profiles()) then raise exception 'not yours'; end if;
  if not exists (select 1 from ch_members m join ch_rooms c on c.id = m.room_id
                 where m.room_id = room and m.profile_id = me and c.kind = 'group') then raise exception 'not member'; end if;
  insert into ch_members(room_id, profile_id)
    select room, f.friend from friends f where f.owner = me and f.friend = any(ids) on conflict do nothing;
end $$;

-- 5) 대화 목록 (방마다 마지막 메시지 하나만 → 전송량 절약)
drop function if exists public.ch_inbox(uuid);
create or replace function public.ch_inbox(me uuid)
returns table(room_id uuid, kind text, name text, owner uuid, created_at timestamptz, members uuid[],
              last_id bigint, last_body text, last_author uuid, last_at timestamptz, last_del boolean)
language sql stable security definer set search_path = public as $$
  select c.id, c.kind, c.name, c.owner, c.created_at,
         (select array_agg(m2.profile_id order by m2.joined_at) from ch_members m2 where m2.room_id = c.id),
         l.id, l.body, l.author, l.created_at, l.del
  from ch_members m
  join ch_rooms c on c.id = m.room_id
  left join lateral (select x.id, x.body, x.author, x.created_at, x.del from ch_messages x
                     where x.room_id = c.id order by x.id desc limit 1) l on true
  where m.profile_id = me and me in (select public.my_profiles())
$$;

revoke all on function public.ch_dm(uuid, uuid) from public, anon;
revoke all on function public.ch_group(text, uuid, uuid[]) from public, anon;
revoke all on function public.ch_add(uuid, uuid, uuid[]) from public, anon;
revoke all on function public.ch_inbox(uuid) from public, anon;
grant execute on function public.ch_dm(uuid, uuid) to authenticated;
grant execute on function public.ch_group(text, uuid, uuid[]) to authenticated;
grant execute on function public.ch_add(uuid, uuid, uuid[]) to authenticated;
grant execute on function public.ch_inbox(uuid) to authenticated;

grant select, update on public.ch_rooms to authenticated;
grant select, delete on public.ch_members to authenticated;
grant select, insert, delete on public.ch_messages to authenticated;

-- 6) 아무도 없는 그룹방은 저절로 지우기
create or replace function public.ch_gc() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from ch_rooms where id = old.room_id and not exists (select 1 from ch_members where room_id = old.room_id);
  return null;
end $$;
drop trigger if exists ch_gc_t on public.ch_members;
create trigger ch_gc_t after delete on public.ch_members for each row execute function public.ch_gc();

-- 7) 실시간 (새 메시지만 바로 전달)
do $$ begin
  alter publication supabase_realtime add table public.ch_messages;
exception when duplicate_object then null; end $$;

-- 도우미: 그 사람이 나를 친구로 두었는지 (친구 목록 표는 서로 못 보니까 대신 확인)
create or replace function public.fr_has(h uuid, a uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from friends f where f.owner = h and f.friend = a)
$$;
create or replace function public.fr_has_me(h uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from friends f where f.owner = h and f.friend in (select public.my_profiles()))
$$;
revoke all on function public.fr_has(uuid, uuid) from public, anon;
revoke all on function public.fr_has_me(uuid) from public, anon;
grant execute on function public.fr_has(uuid, uuid) to authenticated;
grant execute on function public.fr_has_me(uuid) to authenticated;

-- 8) 친구 집 놀러 가기 (내가 공개한 것만 친구가 봐요)
create table if not exists public.home_pub (
  profile_id  uuid primary key references public.profiles(id) on delete cascade,
  meta        jsonb not null default '{}'::jsonb check (pg_column_size(meta) < 400000),
  imgs        jsonb not null default '{}'::jsonb check (pg_column_size(imgs) < 1600000),
  img_v       text not null default '' check (char_length(img_v) <= 80),
  updated_at  timestamptz not null default now()
);
alter table public.home_pub enable row level security;
drop policy if exists hp_sel on public.home_pub;
drop policy if exists hp_ins on public.home_pub;
drop policy if exists hp_upd on public.home_pub;
drop policy if exists hp_del on public.home_pub;
create policy hp_sel on public.home_pub for select to authenticated
  using (profile_id in (select public.my_profiles())
         or public.fr_has_me(home_pub.profile_id));
create policy hp_ins on public.home_pub for insert to authenticated
  with check (profile_id in (select public.my_profiles()));
create policy hp_upd on public.home_pub for update to authenticated
  using (profile_id in (select public.my_profiles())) with check (profile_id in (select public.my_profiles()));
create policy hp_del on public.home_pub for delete to authenticated
  using (profile_id in (select public.my_profiles()));
grant select, insert, update, delete on public.home_pub to authenticated;

-- 9) 내 메시지 지우기 (모두의 화면에서 "삭제된 메시지예요")
create or replace function public.ch_del(mid bigint, me uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if me not in (select public.my_profiles()) then raise exception 'not yours'; end if;
  update ch_messages set body = '', quote = null, del = true where id = mid and author = me;
end $$;
revoke all on function public.ch_del(bigint, uuid) from public, anon;
grant execute on function public.ch_del(bigint, uuid) to authenticated;

-- 10) 180일 지난 채팅은 저절로 지우기 (새 메시지가 올 때 그 방 것만 조금씩)
create or replace function public.ch_trim() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from ch_messages where room_id = new.room_id and created_at < now() - interval '180 days';
  return null;
end $$;
drop trigger if exists ch_trim_t on public.ch_messages;
create trigger ch_trim_t after insert on public.ch_messages for each row execute function public.ch_trim();

-- 11) 방명록 (친구 집에 남기는 쪽지)
create table if not exists public.guestbook (
  id          uuid primary key default gen_random_uuid(),
  host        uuid not null references public.profiles(id) on delete cascade,
  author      uuid not null references public.profiles(id) on delete cascade,
  name        text not null default '' check (char_length(name) <= 20),
  body        text not null check (char_length(body) between 1 and 200),
  color       text not null default '#fff6a8' check (color ~ '^#[0-9a-fA-F]{6}$'),
  created_at  timestamptz not null default now()
);
create index if not exists guestbook_host_idx on public.guestbook (host, created_at desc);
alter table public.guestbook enable row level security;
drop policy if exists gb_sel on public.guestbook;
drop policy if exists gb_ins on public.guestbook;
drop policy if exists gb_del on public.guestbook;
create policy gb_sel on public.guestbook for select to authenticated
  using (host in (select public.my_profiles()) or author in (select public.my_profiles())
         or public.fr_has_me(guestbook.host));
create policy gb_ins on public.guestbook for insert to authenticated
  with check (author in (select public.my_profiles())
              and public.fr_has(guestbook.host, guestbook.author));
create policy gb_del on public.guestbook for delete to authenticated
  using (host in (select public.my_profiles()) or author in (select public.my_profiles()));
grant select, insert, delete on public.guestbook to authenticated;

-- 12) 운영자 공지 (모두에게 한 번 뜨는 창)
create table if not exists public.notices (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(title) between 1 and 60),
  body        text not null check (char_length(body) between 1 and 2000),
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
alter table public.notices enable row level security;
drop policy if exists nt_sel on public.notices;
drop policy if exists nt_ins on public.notices;
drop policy if exists nt_upd on public.notices;
drop policy if exists nt_del on public.notices;
create policy nt_sel on public.notices for select to authenticated using (active or public.is_admin());
create policy nt_ins on public.notices for insert to authenticated with check (public.is_admin());
create policy nt_upd on public.notices for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy nt_del on public.notices for delete to authenticated using (public.is_admin());
grant select, insert, update, delete on public.notices to authenticated;

-- 13) 우편 (한 명에게 또는 모두에게, 초대 코드도 넣을 수 있어요)
create table if not exists public.mail (
  id          uuid primary key default gen_random_uuid(),
  to_user     uuid references auth.users(id) on delete cascade,
  title       text not null check (char_length(title) between 1 and 60),
  body        text not null default '' check (char_length(body) <= 3000),
  code        text check (code is null or char_length(code) <= 20),
  from_name   text not null default '운영자' check (char_length(from_name) <= 20),
  created_at  timestamptz not null default now()
);
create index if not exists mail_to_idx on public.mail (to_user, created_at desc);
alter table public.mail enable row level security;
drop policy if exists ml_sel on public.mail;
drop policy if exists ml_ins on public.mail;
drop policy if exists ml_del on public.mail;
create policy ml_sel on public.mail for select to authenticated using (to_user is null or to_user = auth.uid() or public.is_admin());
create policy ml_ins on public.mail for insert to authenticated with check (public.is_admin());
create policy ml_del on public.mail for delete to authenticated using (public.is_admin());
grant select, insert, delete on public.mail to authenticated;

-- 14) 운영자 화면용: 사람 목록 · 서버 상황
create or replace function public.admin_people()
returns table(id uuid, email text, names text, created_at timestamptz)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  return query
    select u.id, u.email::text,
           coalesce((select string_agg(p.name, ', ') from public.profiles p where p.owner = u.id),
                    (select i.used_name from public.invites i where i.used_email = u.email limit 1), '')::text,
           u.created_at
    from auth.users u
    where u.email is not null
    order by u.created_at;
end $$;
create or replace function public.admin_stats() returns json
language plpgsql stable security definer set search_path = public, auth, storage as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  return json_build_object(
    'users',   (select count(*) from auth.users where email is not null),
    'new30',   (select count(*) from auth.users where email is not null and created_at > now() - interval '30 days'),
    'profiles',(select count(*) from public.profiles),
    'active7', (select count(*) from public.profiles where updated_at > now() - interval '7 days'),
    'msgs',    (select count(*) from public.ch_messages),
    'gb',      (select count(*) from public.guestbook),
    'homes',   (select count(*) from public.home_pub),
    'db',      pg_database_size(current_database()),
    'storage', (select coalesce(sum((metadata->>'size')::bigint), 0) from storage.objects)
  );
end $$;
revoke all on function public.admin_people() from public, anon;
revoke all on function public.admin_stats() from public, anon;
grant execute on function public.admin_people() to authenticated;
grant execute on function public.admin_stats() to authenticated;

-- 15) 생일 (친구 목록에 🎂)
alter table public.profiles add column if not exists bday text check (bday is null or bday ~ '^\d{2}-\d{2}$');

-- 16) 츄르 선물 (응원 종류에 '선물' 추가)
alter table public.pokes drop constraint if exists pokes_kind_check;
alter table public.pokes add constraint pokes_kind_check check (kind in ('cheer', 'poke', 'heart', 'gift'));

-- 17) 친구 일기에 내 사진 스티커 붙이기 (작게 줄인 사진이 들어갈 만큼 늘림)
alter table public.dx_stickers drop constraint if exists dx_stickers_item_check;
alter table public.dx_stickers add constraint dx_stickers_item_check check (pg_column_size(item) < 60000);

notify pgrst, 'reload schema';
