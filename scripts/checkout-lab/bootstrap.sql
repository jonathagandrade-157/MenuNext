-- SOMENTE em banco descartavel criado pelo runner. Simula os schemas gerenciados, sem GoTrue/Storage/Realtime reais.
set request.jwt.claims='{}';
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb, raw_app_meta_data jsonb default '{}'::jsonb, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub','')::uuid $$;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role' $$;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
create schema storage;
create table storage.buckets(id text primary key,name text, public boolean, file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner uuid,owner_id text, metadata jsonb default '{}'::jsonb, created_at timestamptz default now(),updated_at timestamptz default now());
alter table storage.objects enable row level security;
grant usage on schema auth,storage,public to anon,authenticated,service_role;
grant select on auth.users to authenticated,service_role;
grant all on all tables in schema storage to anon,authenticated,service_role;
alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;
-- Igual ao Supabase: funções novas em public ficam executáveis por anon/authenticated/service_role (as migrations
-- revogam quando precisam). Sem isto o laboratório negaria ao servidor o que o Supabase real permite.
alter default privileges in schema public grant all on functions to anon,authenticated,service_role;
create publication supabase_realtime;
