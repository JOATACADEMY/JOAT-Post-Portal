-- JOAT Post Portal: Core accounts, sessions and authoritative clock
-- The same prerequisites are also embedded at the top of the original document migration for clean installs.
-- Safe to apply to an existing project: it creates missing objects and does not delete data.

create table if not exists public.portal_accounts (
    id uuid primary key default gen_random_uuid(),
    account_name text not null check (char_length(account_name) between 1 and 100),
    reference_id text not null unique check (char_length(reference_id) between 1 and 60),
    password_hash text not null,
    password_salt text not null,
    is_admin boolean not null default false,
    is_suspended boolean not null default false,
    created_at timestamptz not null default now(),
    last_seen_at timestamptz
);

create table if not exists public.portal_sessions (
    id uuid primary key default gen_random_uuid(),
    account_id uuid not null references public.portal_accounts(id) on delete cascade,
    token_hash text not null unique,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null
);

-- Bring forward older manually-created core tables without dropping records.
alter table public.portal_accounts
    add column if not exists is_admin boolean not null default false;
alter table public.portal_accounts
    add column if not exists is_suspended boolean not null default false;
alter table public.portal_accounts
    add column if not exists created_at timestamptz not null default now();
alter table public.portal_accounts
    add column if not exists last_seen_at timestamptz;
alter table public.portal_sessions
    add column if not exists created_at timestamptz not null default now();

create unique index if not exists idx_portal_accounts_reference_id_unique
    on public.portal_accounts(reference_id);
create unique index if not exists idx_portal_sessions_token_hash_unique
    on public.portal_sessions(token_hash);

create index if not exists idx_portal_sessions_account
    on public.portal_sessions(account_id);

create index if not exists idx_portal_sessions_expiry
    on public.portal_sessions(expires_at);

-- Edge Functions use the service-role client and PostgreSQL's clock.
-- VOLATILE is intentional: every call obtains the current database time.
create or replace function public.portal_server_now()
returns timestamptz
language sql
volatile
security definer
set search_path = pg_catalog
as $$
    select pg_catalog.clock_timestamp();
$$;

alter table public.portal_accounts enable row level security;
alter table public.portal_sessions enable row level security;

revoke all on public.portal_accounts from anon, authenticated;
revoke all on public.portal_sessions from anon, authenticated;
revoke all on function public.portal_server_now() from public, anon, authenticated;
grant all on public.portal_accounts to service_role;
grant all on public.portal_sessions to service_role;
grant execute on function public.portal_server_now() to service_role;

comment on table public.portal_accounts is
    'JOAT Post Portal local accounts. Access only through trusted Edge Functions.';
comment on table public.portal_sessions is
    'Hashed bearer-token sessions for JOAT Post Portal. Raw tokens are never stored.';
comment on function public.portal_server_now() is
    'Returns the authoritative PostgreSQL clock for session and document expiry checks.';

-- Ensure trusted Edge Functions retain explicit access after the public roles
-- are revoked. This is safe on existing installations and changes no records.
grant all on public.portal_batches to service_role;
grant all on public.portal_documents to service_role;
grant all on public.portal_deliveries to service_role;
grant all on public.portal_complaints to service_role;
grant all on public.portal_audit_logs to service_role;
