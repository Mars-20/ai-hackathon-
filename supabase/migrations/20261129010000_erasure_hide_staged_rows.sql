-- Soft-deleted tenant rows must disappear from authenticated and anonymous
-- Data API access while the 30-day hard-delete period is running. Existing
-- permissive workspace policies continue to authorize active rows; this
-- restrictive policy adds the `deleted_at IS NULL` condition to every
-- operation without replacing those policies. service_role maintenance jobs
-- intentionally bypass RLS and retain access for the scheduled purge.
do $$
declare
  target record;
begin
  for target in
    select table_name
      from public.tenant_data_tables
     where erasure_managed = true
       and soft_delete_column = 'deleted_at'
  loop
    execute format(
      'drop policy if exists erasure_hide_staged_rows on public.%I',
      target.table_name
    );
    execute format(
      'create policy erasure_hide_staged_rows on public.%I as restrictive for all to anon, authenticated using (deleted_at is null) with check (deleted_at is null)',
      target.table_name
    );
  end loop;
end;
$$;
