-- NamaCut phase-one schema. Apply with the Supabase SQL editor or CLI.
-- Country and age range live in a private table; public profiles expose only usernames.

create table if not exists public.public_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null,
  created_at timestamptz not null default now(),
  constraint public_profiles_username_format check (username ~ '^[A-Za-z0-9_]{3,24}$')
);

create unique index if not exists public_profiles_username_lower_key
  on public.public_profiles (lower(username));

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  country_code text,
  age_band text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_country_code_format check (country_code is null or country_code = 'OTHER' or country_code ~ '^[A-Z]{2}$'),
  constraint profiles_age_band_allowed check (age_band is null or age_band in ('18-24', '25-34', '35-44', '45+'))
);

create table if not exists public.community_posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null default auth.uid() references public.public_profiles(id) on delete cascade,
  title text not null check (char_length(title) between 8 and 140),
  body text not null check (char_length(body) between 20 and 6000),
  category text not null check (category in ('editing', 'color', 'storytelling', 'resources')),
  score integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists community_posts_created_at_idx on public.community_posts (created_at desc);
create index if not exists community_posts_score_idx on public.community_posts (score desc);

create table if not exists public.community_votes (
  post_id uuid not null references public.community_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  value smallint not null check (value in (-1, 1)),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

alter table public.public_profiles enable row level security;
alter table public.profiles enable row level security;
alter table public.community_posts enable row level security;
alter table public.community_votes enable row level security;

drop policy if exists "Public usernames are readable" on public.public_profiles;
create policy "Public usernames are readable" on public.public_profiles for select using (true);

drop policy if exists "Users can read their private profile" on public.profiles;
create policy "Users can read their private profile" on public.profiles for select to authenticated using ((select auth.uid()) = id);
drop policy if exists "Users can update their private profile" on public.profiles;
create policy "Users can update their private profile" on public.profiles for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

drop policy if exists "Community posts are public" on public.community_posts;
create policy "Community posts are public" on public.community_posts for select using (true);
drop policy if exists "Signed-in users can publish posts as themselves" on public.community_posts;
create policy "Signed-in users can publish posts as themselves" on public.community_posts for insert to authenticated with check ((select auth.uid()) = author_id);
drop policy if exists "Authors can edit their posts" on public.community_posts;
create policy "Authors can edit their posts" on public.community_posts for update to authenticated using ((select auth.uid()) = author_id) with check ((select auth.uid()) = author_id);
drop policy if exists "Authors can delete their posts" on public.community_posts;
create policy "Authors can delete their posts" on public.community_posts for delete to authenticated using ((select auth.uid()) = author_id);

drop policy if exists "Votes are publicly readable" on public.community_votes;
drop policy if exists "Users can read their own votes" on public.community_votes;
create policy "Users can read their own votes" on public.community_votes for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "Users can insert their own votes" on public.community_votes;
create policy "Users can insert their own votes" on public.community_votes for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "Users can update their own votes" on public.community_votes;
create policy "Users can update their own votes" on public.community_votes for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "Users can remove their own votes" on public.community_votes;
create policy "Users can remove their own votes" on public.community_votes for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.public_profiles, public.profiles, public.community_posts, public.community_votes from anon, authenticated;
grant select on public.public_profiles to anon, authenticated;
grant select on public.profiles to authenticated;
grant select on public.community_posts to anon, authenticated;
grant insert (author_id, title, body, category) on public.community_posts to authenticated;
grant update (title, body, category, updated_at) on public.community_posts to authenticated;
grant delete on public.community_posts to authenticated;
grant select on public.community_votes to authenticated;
-- Votes must go through the RPC so clients cannot bypass toggle and score rules.

create or replace function public.handle_new_namacut_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_username text := lower(coalesce(new.raw_user_meta_data ->> 'username', ''));
  requested_country text := upper(coalesce(new.raw_user_meta_data ->> 'country_code', ''));
  requested_age text := coalesce(new.raw_user_meta_data ->> 'age_band', '');
begin
  if requested_username !~ '^[a-z0-9_]{3,24}$' then
    requested_username := 'maker_' || substr(replace(new.id::text, '-', ''), 1, 12);
  end if;
  if requested_country !~ '^([A-Z]{2}|OTHER)$' then requested_country := ''; end if;
  if requested_age not in ('18-24', '25-34', '35-44', '45+') then requested_age := ''; end if;

  insert into public.public_profiles (id, username) values (new.id, requested_username);
  insert into public.profiles (id, country_code, age_band)
  values (new.id, nullif(requested_country, ''), nullif(requested_age, ''));
  return new;
end;
$$;

revoke all on function public.handle_new_namacut_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created_namacut on auth.users;
create trigger on_auth_user_created_namacut
  after insert on auth.users
  for each row execute function public.handle_new_namacut_user();

create or replace function public.update_my_profile(p_username text, p_country_code text, p_age_band text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  normalized_username text := lower(trim(coalesce(p_username, '')));
  normalized_country text := nullif(upper(trim(coalesce(p_country_code, ''))), '');
  normalized_age text := nullif(trim(coalesce(p_age_band, '')), '');
begin
  if current_user_id is null then raise exception 'not_authenticated'; end if;
  if normalized_username !~ '^[a-z0-9_]{3,24}$' then raise exception 'invalid_username'; end if;
  if normalized_country is not null and normalized_country <> 'OTHER' and normalized_country !~ '^[A-Z]{2}$' then raise exception 'invalid_country'; end if;
  if normalized_age is not null and normalized_age not in ('18-24', '25-34', '35-44', '45+') then raise exception 'invalid_age_band'; end if;

  update public.public_profiles set username = normalized_username where id = current_user_id;
  if not found then raise exception 'profile_not_found'; end if;
  update public.profiles set country_code = normalized_country, age_band = normalized_age, updated_at = now() where id = current_user_id;
end;
$$;

revoke all on function public.update_my_profile(text, text, text) from public, anon;
grant execute on function public.update_my_profile(text, text, text) to authenticated;

create or replace function public.is_username_available(p_username text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select lower(trim(coalesce(p_username, ''))) ~ '^[a-z0-9_]{3,24}$'
    and not exists (
      select 1 from public.public_profiles
      where lower(username) = lower(trim(coalesce(p_username, '')))
    );
$$;

revoke all on function public.is_username_available(text) from public;
grant execute on function public.is_username_available(text) to anon, authenticated;

create or replace function public.adjust_community_post_score()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.community_posts set score = score + new.value where id = new.post_id;
    return new;
  elsif tg_op = 'DELETE' then
    update public.community_posts set score = score - old.value where id = old.post_id;
    return old;
  else
    update public.community_posts set score = score + new.value - old.value where id = new.post_id;
    return new;
  end if;
end;
$$;

revoke all on function public.adjust_community_post_score() from public, anon, authenticated;
drop trigger if exists community_vote_score_change on public.community_votes;
create trigger community_vote_score_change
  after insert or update or delete on public.community_votes
  for each row execute function public.adjust_community_post_score();

create or replace function public.cast_community_vote(p_post_id uuid, p_value smallint)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  existing_value smallint;
  resulting_score integer;
begin
  if current_user_id is null then raise exception 'not_authenticated'; end if;
  if p_value not in (-1, 1) then raise exception 'invalid_vote'; end if;
  select value into existing_value from public.community_votes where post_id = p_post_id and user_id = current_user_id;
  if existing_value = p_value then
    delete from public.community_votes where post_id = p_post_id and user_id = current_user_id;
  else
    insert into public.community_votes (post_id, user_id, value) values (p_post_id, current_user_id, p_value)
      on conflict (post_id, user_id) do update set value = excluded.value;
  end if;
  select score into resulting_score from public.community_posts where id = p_post_id;
  if resulting_score is null then raise exception 'post_not_found'; end if;
  return resulting_score;
end;
$$;

revoke all on function public.cast_community_vote(uuid, smallint) from public, anon;
grant execute on function public.cast_community_vote(uuid, smallint) to authenticated;
