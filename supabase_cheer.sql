-- 정말바이러스아닙니다 · 친구한테 응원 보내기
-- Supabase > SQL Editor 에 붙여 넣고 Run (한 번만)

create table if not exists public.pokes (
  id bigint generated always as identity primary key,
  from_id uuid not null references public.profiles(id) on delete cascade,
  to_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('cheer', 'poke', 'heart')),
  created_at timestamptz not null default now()
);
create index if not exists pokes_to_idx on public.pokes (to_id, id);

alter table public.pokes enable row level security;

drop policy if exists k_ins on public.pokes;
drop policy if exists k_sel on public.pokes;
drop policy if exists k_del on public.pokes;
-- 친구한테만 보낼 수 있어요
create policy k_ins on public.pokes for insert to authenticated with check (
  from_id = auth.uid() and exists (select 1 from public.friends f where f.owner = auth.uid() and f.friend = to_id)
);
-- 나한테 온 것만 보고 지울 수 있어요
create policy k_sel on public.pokes for select to authenticated using (to_id = auth.uid());
create policy k_del on public.pokes for delete to authenticated using (to_id = auth.uid());

-- 같은 친구한테 10초에 한 번까지만
create or replace function public.pokes_slow() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from pokes where from_id = new.from_id and to_id = new.to_id and created_at > now() - interval '10 seconds') then
    raise exception 'too fast';
  end if;
  return new;
end $$;
drop trigger if exists pokes_slow on public.pokes;
create trigger pokes_slow before insert on public.pokes for each row execute function public.pokes_slow();

grant select, insert, delete on public.pokes to authenticated;
revoke all on public.pokes from anon;
notify pgrst, 'reload schema';
