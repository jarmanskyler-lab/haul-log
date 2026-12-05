-- Steve Jarman Livestock Transportation: database setup.
-- Paste all of this into Supabase > SQL Editor > New query, then click Run. Safe to run twice.
-- Everyone who can sign in shares the business records. Turn OFF "Allow new users to sign up"
-- (Authentication > Sign In / Providers) so only the people you add can sign in.

create table if not exists loads  (id uuid primary key, data jsonb not null, updated_at timestamptz not null default now(), deleted boolean not null default false);
create table if not exists events (id uuid primary key, load_id uuid not null, data jsonb not null, updated_at timestamptz not null default now(), deleted boolean not null default false);
create table if not exists media  (id uuid primary key, load_id uuid not null, path text, data jsonb not null, updated_at timestamptz not null default now(), deleted boolean not null default false);

create index if not exists loads_updated  on loads  (updated_at);
create index if not exists events_updated on events (updated_at);
create index if not exists media_updated  on media  (updated_at);

alter table loads  enable row level security;
alter table events enable row level security;
alter table media  enable row level security;

drop policy if exists "team loads"  on loads;
drop policy if exists "team events" on events;
drop policy if exists "team media"  on media;
create policy "team loads"  on loads  for all to authenticated using (true) with check (true);
create policy "team events" on events for all to authenticated using (true) with check (true);
create policy "team media"  on media  for all to authenticated using (true) with check (true);

-- Photos and videos
insert into storage.buckets (id, name, public) values ('media', 'media', false) on conflict (id) do nothing;
drop policy if exists "team files read"   on storage.objects;
drop policy if exists "team files write"  on storage.objects;
drop policy if exists "team files update" on storage.objects;
drop policy if exists "team files delete" on storage.objects;
create policy "team files read"   on storage.objects for select to authenticated using (bucket_id = 'media');
create policy "team files write"  on storage.objects for insert to authenticated with check (bucket_id = 'media');
create policy "team files update" on storage.objects for update to authenticated using (bucket_id = 'media');
create policy "team files delete" on storage.objects for delete to authenticated using (bucket_id = 'media');

-- Newer projects need table permissions granted to signed-in users explicitly.
grant usage on schema public to authenticated;
grant select, insert, update, delete on table loads, events, media to authenticated;
