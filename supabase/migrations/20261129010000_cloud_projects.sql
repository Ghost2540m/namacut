-- Optional explicit cloud backups. Run after the initial identity/community schema.
-- Media is private; local editing does not upload anything automatically.

create table if not exists public.editor_projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  local_id text not null check (local_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'),
  revision uuid not null,
  chunk_count integer not null check (chunk_count between 1 and 65),
  archive_bytes bigint not null check (archive_bytes between 48 and 541065264),
  name text not null check (char_length(name) <= 80),
  clip_count integer not null check (clip_count between 0 and 11000),
  duration double precision not null check (duration >= 0 and duration < 'Infinity'::double precision),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint editor_projects_owner_local_unique unique (owner_id, local_id),
  constraint editor_projects_chunk_count_matches check (chunk_count = ((archive_bytes + 8388607) / 8388608))
);

create index if not exists editor_projects_owner_updated_idx
  on public.editor_projects (owner_id, updated_at desc);

alter table public.editor_projects enable row level security;

drop policy if exists "Owners can read project backups" on public.editor_projects;
create policy "Owners can read project backups" on public.editor_projects
  for select to authenticated using ((select auth.uid()) = owner_id);

drop policy if exists "Owners can create project backups" on public.editor_projects;
create policy "Owners can create project backups" on public.editor_projects
  for insert to authenticated with check ((select auth.uid()) = owner_id);

drop policy if exists "Owners can update project backups" on public.editor_projects;
create policy "Owners can update project backups" on public.editor_projects
  for update to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

drop policy if exists "Owners can delete project backups" on public.editor_projects;
create policy "Owners can delete project backups" on public.editor_projects
  for delete to authenticated using ((select auth.uid()) = owner_id);

revoke all on public.editor_projects from anon, authenticated;
grant select, delete on public.editor_projects to authenticated;
grant insert (owner_id, local_id, revision, chunk_count, archive_bytes, name, clip_count, duration)
  on public.editor_projects to authenticated;
-- PostgREST upsert includes the conflict columns in its UPDATE. The trigger below
-- permits unchanged keys and rejects attempts to move an existing row's identity.
grant update (owner_id, local_id, revision, chunk_count, archive_bytes, name, clip_count, duration)
  on public.editor_projects to authenticated;

create or replace function public.touch_editor_project_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.owner_id is distinct from old.owner_id or new.local_id is distinct from old.local_id then
    raise exception 'project_identity_is_immutable';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.touch_editor_project_updated_at() from public, anon, authenticated;
drop trigger if exists editor_projects_updated_at on public.editor_projects;
create trigger editor_projects_updated_at before update on public.editor_projects
  for each row execute function public.touch_editor_project_updated_at();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('project-backups', 'project-backups', false, 8388608, array['application/octet-stream'])
on conflict (id) do update set public = false, file_size_limit = 8388608,
  allowed_mime_types = array['application/octet-stream'];

-- First folder is always the authenticated user's UUID. No public/signed URLs
-- are generated, and immutable revision paths do not need UPDATE permission.
drop policy if exists "Owners read private project chunks" on storage.objects;
create policy "Owners read private project chunks" on storage.objects
  for select to authenticated using (
    bucket_id = 'project-backups' and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

drop policy if exists "Owners upload private project chunks" on storage.objects;
create policy "Owners upload private project chunks" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'project-backups' and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

drop policy if exists "Owners delete private project chunks" on storage.objects;
create policy "Owners delete private project chunks" on storage.objects
  for delete to authenticated using (
    bucket_id = 'project-backups' and (storage.foldername(name))[1] = (select auth.uid()::text)
  );
