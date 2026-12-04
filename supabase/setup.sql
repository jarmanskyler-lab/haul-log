-- Run once in the Supabase SQL editor. Creates the backup tables and photo storage.
-- Each row belongs to the signed-in user; nobody else can read or change it.
create table if not exists loads  (id uuid primary key, owner uuid not null default auth.uid(), data jsonb not null, updated_at timestamptz default now());
create table if not exists events (id uuid primary key, owner uuid not null default auth.uid(), load_id uuid not null, data jsonb not null);
create table if not exists media  (id uuid primary key, owner uuid not null default auth.uid(), load_id uuid not null, path text not null, data jsonb not null);

alter table loads  enable row level security;
alter table events enable row level security;
alter table media  enable row level security;

create policy "own loads"  on loads  for all using (owner = auth.uid()) with check (owner = auth.uid());
create policy "own events" on events for all using (owner = auth.uid()) with check (owner = auth.uid());
create policy "own media"  on media  for all using (owner = auth.uid()) with check (owner = auth.uid());

insert into storage.buckets (id, name, public) values ('media', 'media', false) on conflict do nothing;
create policy "own files read"   on storage.objects for select using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own files write"  on storage.objects for insert with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own files update" on storage.objects for update using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own files delete" on storage.objects for delete using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
