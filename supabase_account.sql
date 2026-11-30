-- 정말바이러스아닙니다 · 계정 (기록 저장 + 같이 쓰기)
-- Supabase > SQL Editor 에 붙여 넣고 Run (한 번만)

-- 계정 기록 칸 (같이 쓰는 기록 1개 + 접속자별 기록)
create table if not exists public.vault (
  user_id uuid not null references auth.users on delete cascade,
  part text not null check (part ~ '^(shared|p:[A-Za-z0-9_-]{1,40})$'),
  data jsonb not null default '{}'::jsonb,
  rev bigint not null default 1,
  updated_at timestamptz not null default now(),
  primary key (user_id, part)
);
alter table public.vault enable row level security;
drop policy if exists v_all on public.vault;
-- 내 계정 기록만 보고 쓸 수 있어요 (익명 친구용 로그인은 제외)
create policy v_all on public.vault for all to authenticated
  using (user_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false)
  with check (user_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);
grant select, insert, update, delete on public.vault to authenticated;
revoke all on public.vault from anon;

-- 그림 파일 칸 (스티커 · 폰트 · 배경)
insert into storage.buckets (id, name, public, file_size_limit)
values ('vault', 'vault', false, 26214400)
on conflict (id) do nothing;

drop policy if exists vault_files_sel on storage.objects;
drop policy if exists vault_files_ins on storage.objects;
drop policy if exists vault_files_upd on storage.objects;
drop policy if exists vault_files_del on storage.objects;
create policy vault_files_sel on storage.objects for select to authenticated
  using (bucket_id = 'vault' and (storage.foldername(name))[1] = auth.uid()::text);
create policy vault_files_ins on storage.objects for insert to authenticated
  with check (bucket_id = 'vault' and (storage.foldername(name))[1] = auth.uid()::text);
create policy vault_files_upd on storage.objects for update to authenticated
  using (bucket_id = 'vault' and (storage.foldername(name))[1] = auth.uid()::text);
create policy vault_files_del on storage.objects for delete to authenticated
  using (bucket_id = 'vault' and (storage.foldername(name))[1] = auth.uid()::text);

notify pgrst, 'reload schema';
