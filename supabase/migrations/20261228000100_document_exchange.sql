-- JOAT Post Portal: Document Exchange Database
-- Migration: 20261228000100_document_exchange.sql

-- Core prerequisites: accounts, sessions and database clock.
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

-- 1. Document batch records
create table if not exists public.portal_batches (
    id uuid primary key default gen_random_uuid(),
    sender_id uuid not null references public.portal_accounts(id) on delete cascade,
    document_type text not null check (
        document_type in (
            'attendance',
            'assessment',
            'behaviour',
            'question',
            'prepared',
            'marked',
            'report'
        )
    ),
    recipient_count integer not null check (
        recipient_count between 1 and 30
    ),
    total_size_bytes bigint not null default 0 check (
        total_size_bytes between 0 and 20971520
    ),
    status text not null default 'active' check (
        status in ('active', 'recalled', 'expired')
    ),
    created_at timestamptz not null default now(),
    expires_at timestamptz not null default (now() + interval '48 hours')
);

-- 2. Uploaded document records
create table if not exists public.portal_documents (
    id uuid primary key default gen_random_uuid(),
    batch_id uuid not null references public.portal_batches(id) on delete cascade,
    sender_id uuid not null references public.portal_accounts(id) on delete cascade,
    storage_path text not null unique,
    original_filename text not null,
    mime_type text not null,
    size_bytes bigint not null check (
        size_bytes > 0 and size_bytes <= 10485760
    ),
    document_type text not null check (
        document_type in (
            'attendance',
            'assessment',
            'behaviour',
            'question',
            'prepared',
            'marked',
            'report'
        )
    ),
    created_at timestamptz not null default now(),
    expires_at timestamptz not null default (now() + interval '48 hours')
);

-- 3. Individual recipient deliveries
create table if not exists public.portal_deliveries (
    id uuid primary key default gen_random_uuid(),
    batch_id uuid not null references public.portal_batches(id) on delete cascade,
    document_id uuid not null references public.portal_documents(id) on delete cascade,
    sender_id uuid not null references public.portal_accounts(id) on delete cascade,
    recipient_id uuid not null references public.portal_accounts(id) on delete cascade,
    status text not null default 'pending' check (
        status in ('pending', 'received', 'deleted', 'returned')
    ),
    created_at timestamptz not null default now(),
    received_at timestamptz,
    deleted_at timestamptz,
    unique (document_id, recipient_id)
);

-- 4. Complaints
create table if not exists public.portal_complaints (
    id uuid primary key default gen_random_uuid(),
    account_id uuid not null references public.portal_accounts(id) on delete cascade,
    message text not null check (
        char_length(message) between 1 and 2000
    ),
    status text not null default 'open' check (
        status in ('open', 'reviewing', 'resolved', 'closed')
    ),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

-- 5. Security and activity audit records
create table if not exists public.portal_audit_logs (
    id uuid primary key default gen_random_uuid(),
    actor_id uuid references public.portal_accounts(id) on delete set null,
    action text not null,
    target_type text,
    target_id text,
    details jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
);

-- 6. Performance indexes
create index if not exists idx_portal_batches_sender
on public.portal_batches(sender_id);

create index if not exists idx_portal_batches_expiry
on public.portal_batches(expires_at);

create index if not exists idx_portal_documents_batch
on public.portal_documents(batch_id);

create index if not exists idx_portal_documents_sender
on public.portal_documents(sender_id);

create index if not exists idx_portal_documents_expiry
on public.portal_documents(expires_at);

create index if not exists idx_portal_deliveries_recipient
on public.portal_deliveries(recipient_id, status);

create index if not exists idx_portal_deliveries_sender
on public.portal_deliveries(sender_id);

create index if not exists idx_portal_deliveries_batch
on public.portal_deliveries(batch_id);

create index if not exists idx_portal_complaints_account
on public.portal_complaints(account_id);

create index if not exists idx_portal_complaints_status
on public.portal_complaints(status);

create index if not exists idx_portal_audit_created
on public.portal_audit_logs(created_at);

create index if not exists idx_portal_audit_actor
on public.portal_audit_logs(actor_id);

-- 7. Enable Row Level Security
alter table public.portal_batches enable row level security;
alter table public.portal_documents enable row level security;
alter table public.portal_deliveries enable row level security;
alter table public.portal_complaints enable row level security;
alter table public.portal_audit_logs enable row level security;

-- 8. Prevent direct browser access.
-- Trusted Edge Functions use the service role to access these tables.
revoke all on public.portal_batches from anon, authenticated;
revoke all on public.portal_documents from anon, authenticated;
revoke all on public.portal_deliveries from anon, authenticated;
revoke all on public.portal_complaints from anon, authenticated;
revoke all on public.portal_audit_logs from anon, authenticated;

grant all on public.portal_batches to service_role;
grant all on public.portal_documents to service_role;
grant all on public.portal_deliveries to service_role;
grant all on public.portal_complaints to service_role;
grant all on public.portal_audit_logs to service_role;

-- 9. Create a private document storage bucket.
insert into storage.buckets (
    id,
    name,
    public,
    file_size_limit,
    allowed_mime_types
)
values (
    'joat-document-exchange',
    'joat-document-exchange',
    false,
    10485760,
    array[
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    ]
)
on conflict (id) do update set
    public = false,
    file_size_limit = 10485760,
    allowed_mime_types = excluded.allowed_mime_types;

-- No public storage policies are created.
-- Document access will be controlled by the trusted Edge Function.