-- 정말바이러스아닙니다 v25 · 친구 요청 (상대가 수락해야 친구가 돼요)
-- Supabase SQL 편집기에 통째로 붙여 넣고 Run. 다시 실행해도 괜찮아요. 지금 친구 사이는 그대로예요.

create table if not exists public.friend_requests (
  from_p      uuid not null references public.profiles(id) on delete cascade,
  to_p        uuid not null references public.profiles(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (from_p, to_p),
  check (from_p <> to_p)
);
create index if not exists friend_requests_to_idx on public.friend_requests (to_p);
alter table public.friend_requests enable row level security;
drop policy if exists frq_sel on public.friend_requests;
create policy frq_sel on public.friend_requests for select to authenticated
  using (from_p in (select public.my_profiles()) or to_p in (select public.my_profiles()));
-- 넣고 지우는 건 아래 함수로만
grant select on public.friend_requests to authenticated;

-- 친구 요청 보내기 (코드로). 상대가 이미 나한테 요청했으면 바로 친구가 돼요.
create or replace function public.fr_request(c text, me uuid) returns text
language plpgsql security definer set search_path = public as $$
declare t uuid;
begin
  if not exists (select 1 from profiles where id = me and owner = auth.uid()) then raise exception 'notmine'; end if;
  select id into t from profiles where code = upper(trim(c));
  if t is null then raise exception 'nocode'; end if;
  if t = me then raise exception 'self'; end if;
  if exists (select 1 from friends where owner = me and friend = t) then return 'already'; end if;
  if exists (select 1 from friend_requests where from_p = t and to_p = me) then
    insert into friends values (me, t), (t, me) on conflict do nothing;
    delete from friend_requests where (from_p = t and to_p = me) or (from_p = me and to_p = t);
    return 'accepted';
  end if;
  insert into friend_requests(from_p, to_p) values (me, t) on conflict do nothing;
  return 'sent';
end $$;

-- 예전 버전 프로그램이 부르는 함수도 이제 '요청'으로 바뀌어요
create or replace function public.add_friend2(c text, me uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare t uuid;
begin
  perform public.fr_request(c, me);
  select id into t from profiles where code = upper(trim(c));
  return t;
end $$;
create or replace function public.add_friend(c text) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  raise exception 'please update';
end $$;

-- 수락 · 거절 · 보낸 요청 취소
create or replace function public.fr_accept(f uuid, me uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from profiles where id = me and owner = auth.uid()) then raise exception 'notmine'; end if;
  if not exists (select 1 from friend_requests where from_p = f and to_p = me) then raise exception 'norequest'; end if;
  insert into friends values (me, f), (f, me) on conflict do nothing;
  delete from friend_requests where (from_p = f and to_p = me) or (from_p = me and to_p = f);
end $$;
create or replace function public.fr_decline(f uuid, me uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from profiles where id = me and owner = auth.uid()) then raise exception 'notmine'; end if;
  delete from friend_requests where from_p = f and to_p = me;
end $$;
create or replace function public.fr_cancel(t uuid, me uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from profiles where id = me and owner = auth.uid()) then raise exception 'notmine'; end if;
  delete from friend_requests where from_p = me and to_p = t;
end $$;

-- 받은 요청 · 보낸 요청 목록 (아직 친구가 아니라도 이름과 사진은 보여요)
create or replace function public.fr_pending(me uuid)
returns table(dir text, id uuid, name text, av text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select 'in', p.id, p.name, p.av, r.created_at from friend_requests r join profiles p on p.id = r.from_p
   where r.to_p = me and me in (select public.my_profiles())
  union all
  select 'out', p.id, p.name, null::text, r.created_at from friend_requests r join profiles p on p.id = r.to_p
   where r.from_p = me and me in (select public.my_profiles())
  order by 5 desc
$$;

revoke all on function public.fr_request(text, uuid) from public, anon;
revoke all on function public.fr_accept(uuid, uuid) from public, anon;
revoke all on function public.fr_decline(uuid, uuid) from public, anon;
revoke all on function public.fr_cancel(uuid, uuid) from public, anon;
revoke all on function public.fr_pending(uuid) from public, anon;
grant execute on function public.fr_request(text, uuid) to authenticated;
grant execute on function public.fr_accept(uuid, uuid) to authenticated;
grant execute on function public.fr_decline(uuid, uuid) to authenticated;
grant execute on function public.fr_cancel(uuid, uuid) to authenticated;
grant execute on function public.fr_pending(uuid) to authenticated;

notify pgrst, 'reload schema';

-- ========== 방명록 업그레이드 (싸이월드 느낌) ==========
-- 비밀글: 집주인과 쓴 사람만 봐요 / 주인장 답글: 집주인만 달 수 있어요
alter table public.guestbook add column if not exists secret   boolean not null default false;
alter table public.guestbook add column if not exists reply    text;
alter table public.guestbook add column if not exists reply_at timestamptz;
alter table public.guestbook drop constraint if exists guestbook_reply_len;
alter table public.guestbook add constraint guestbook_reply_len check (reply is null or char_length(reply) <= 200);

drop policy if exists gb_sel on public.guestbook;
create policy gb_sel on public.guestbook for select to authenticated
  using (host in (select public.my_profiles()) or author in (select public.my_profiles())
         or (public.fr_has_me(guestbook.host) and not guestbook.secret));

drop policy if exists gb_upd on public.guestbook;
create policy gb_upd on public.guestbook for update to authenticated
  using (host in (select public.my_profiles()))
  with check (host in (select public.my_profiles()));
revoke update on public.guestbook from authenticated;
grant update (reply, reply_at) on public.guestbook to authenticated;
