-- Additive account management and activity metadata. No document contents are stored here.
alter table public.portal_accounts add column if not exists last_login_at timestamptz;
alter table public.portal_accounts add column if not exists last_logout_at timestamptz;
alter table public.portal_accounts add column if not exists deleted_at timestamptz;
-- Existing last_seen_at records successful logins in the previous version.
update public.portal_accounts set last_login_at = last_seen_at
where last_login_at is null and last_seen_at is not null;
create index if not exists idx_portal_documents_sender on public.portal_documents(sender_id);
create index if not exists idx_portal_deliveries_recipient on public.portal_deliveries(recipient_id, status);
-- Count documents, not bytes or batches; exclude recalled batches.
create or replace function public.portal_account_document_counts()
returns table(account_id uuid, sent bigint, received bigint)
language sql stable security definer set search_path = pg_catalog, public
as $$
  select a.id,
    (select count(*) from public.portal_documents d join public.portal_batches b on b.id=d.batch_id
      where d.sender_id=a.id and b.status <> 'recalled'),
    (select count(*) from public.portal_deliveries v join public.portal_batches b on b.id=v.batch_id
      where v.recipient_id=a.id and v.status in ('received','returned') and b.status <> 'recalled')
  from public.portal_accounts a where a.deleted_at is null;
$$;
revoke all on function public.portal_account_document_counts() from public, anon, authenticated;
grant execute on function public.portal_account_document_counts() to service_role;
