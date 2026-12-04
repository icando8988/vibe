-- Threads Kit v1.04 app data. Storage is deliberately provisioned by the
-- operator SQL in operations/threads-kit/ so PGlite does not require Supabase storage.
create or replace function public.threads_kit_set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end;
$$;

create table public.threads_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  content text not null,
  image_url text,
  video_filename text,
  status text not null default 'draft' check (status in ('draft','scheduled','publishing','published','failed')),
  scheduled_at timestamptz,
  threads_post_id text,
  threads_permalink text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index threads_posts_user_status_idx on public.threads_posts(user_id,status);
create index threads_posts_scheduled_dispatch_idx on public.threads_posts(scheduled_at) where status='scheduled';

create table public.threads_categories (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  name text not null, color text, sort_order integer not null default 0, created_at timestamptz not null default now()
);
create table public.threads_candidates (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  source_type text not null check(source_type in ('http','rss','perplexity')), source_input text not null,
  title text not null, content text not null, keywords text[] not null default '{}'::text[],
  status text not null default 'collected' check(status in ('collected','used')),
  category_id uuid references public.threads_categories(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index threads_candidates_user_id_idx on public.threads_candidates(user_id);

create table public.threads_newsblur_accounts (
  id uuid primary key default gen_random_uuid(), user_id uuid not null unique references auth.users(id) on delete cascade,
  username text not null, key_version integer not null check(key_version > 0), aad_version integer not null check(aad_version = 1),
  ciphertext text not null, nonce text not null, auth_tag text not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.threads_member_scheduler (
  user_id uuid primary key references auth.users(id) on delete cascade,
  mode text not null default 'cronjob' check(mode in ('vercel','cronjob')),
  token_hash text not null unique, cronjob_job_id bigint, active boolean not null default false, paused boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

do $$ declare t text; begin
  foreach t in array array['threads_posts','threads_candidates','threads_newsblur_accounts','threads_member_scheduler'] loop
    execute format('drop trigger if exists %I_set_updated_at on public.%I',t,t);
    execute format('create trigger %I_set_updated_at before update on public.%I for each row execute function public.threads_kit_set_updated_at()',t,t);
  end loop;
  foreach t in array array['threads_posts','threads_categories','threads_candidates','threads_newsblur_accounts','threads_member_scheduler'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on table public.%I from public, anon, authenticated',t);
    execute format('grant select, insert, update, delete on table public.%I to service_role',t);
  end loop;
end $$;
