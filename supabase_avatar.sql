-- 정말바이러스아닙니다 · 친구한테 프로필 사진 보이기
-- Supabase > SQL Editor 에 붙여 넣고 Run (한 번만)

alter table public.profiles add column if not exists av text;
alter table public.profiles drop constraint if exists profiles_av_ok;
alter table public.profiles add constraint profiles_av_ok
  check (av is null or (length(av) < 40000 and av ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$'));
notify pgrst, 'reload schema';
