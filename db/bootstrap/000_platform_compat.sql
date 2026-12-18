-- 000_platform_compat.sql
--
-- Runs before supabase/migrations/* on a plain Aurora PostgreSQL (or
-- local Postgres) database. It provides the small slice of Supabase's
-- platform those migrations reference, mapped onto how this app runs on
-- AWS, so the 63 existing migrations and their 165 row-level security
-- policies apply unchanged:
--
--   Supabase                 Here
--   -----------------------  ------------------------------------------
--   roles anon /             NOLOGIN roles. The app's database user is a
--   authenticated /          member of `authenticated` and switches to it
--   service_role             per transaction (src/server/platform/db
--                            withTenant), so policies `TO authenticated`
--                            apply. System work runs as the owner, which
--                            bypasses RLS, as service_role did.
--   auth.uid()               current_setting('app.user_id'), set per
--                            transaction by withTenant.
--   auth.role()              'authenticated' when a tenant is set, else
--                            'service_role'.
--   auth.users               A local users table keyed by the Cognito
--                            `sub`. Inserting a row fires the existing
--                            account/profile bootstrap trigger.
--   storage.buckets/objects  Inert stand-ins so the bucket migrations
--                            apply. Files live in S3; these are dropped
--                            once phase 5 moves storage off them.
--   supabase_realtime        An empty publication. Live updates go
--                            through AppSync Events instead.
--   schema `extensions`      Where pgvector is installed.
--
-- Idempotent: safe to run on every deploy.

-- ---------------------------------------------------------------
-- Roles
-- ---------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
  END IF;
END $$;

-- The connecting (owner) user must be able to SET ROLE authenticated.
DO $$
BEGIN
  EXECUTE format('GRANT authenticated TO %I', current_user);
  -- Signed-out requests (withAnonymous) run as anon.
  EXECUTE format('GRANT anon TO %I', current_user);
  EXECUTE format('GRANT service_role TO %I', current_user);
END $$;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
-- Supabase grants table privileges to these roles by default and lets
-- RLS decide; mirror that for tables created by later migrations.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO authenticated, service_role;

-- ---------------------------------------------------------------
-- Extensions
-- ---------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS extensions;
GRANT USAGE ON SCHEMA extensions TO anon, authenticated, service_role;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ---------------------------------------------------------------
-- auth: identity of the current request
-- ---------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS auth.users (
  -- Cognito `sub`.
  id UUID PRIMARY KEY,
  email TEXT UNIQUE,
  raw_user_meta_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT ON auth.users TO service_role;

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.user_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION auth.role()
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT CASE
    WHEN NULLIF(current_setting('app.user_id', true), '') IS NULL THEN 'service_role'
    ELSE 'authenticated'
  END
$$;

GRANT EXECUTE ON FUNCTION auth.uid(), auth.role() TO anon, authenticated, service_role;

-- ---------------------------------------------------------------
-- storage: inert stand-ins (files are in S3)
-- ---------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS storage;
GRANT USAGE ON SCHEMA storage TO anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS storage.buckets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  public BOOLEAN NOT NULL DEFAULT false,
  file_size_limit BIGINT,
  allowed_mime_types TEXT[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS storage.objects (
  id UUID PRIMARY KEY DEFAULT extensions.gen_random_uuid(),
  bucket_id TEXT REFERENCES storage.buckets (id),
  name TEXT,
  owner UUID,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION storage.foldername(name TEXT)
RETURNS TEXT[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT (string_to_array(name, '/'))[1 : array_length(string_to_array(name, '/'), 1) - 1]
$$;

-- ---------------------------------------------------------------
-- Realtime publication referenced by migrations (unused on AWS)
-- ---------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;
END $$;
