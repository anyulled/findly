-- Older channel IDs remain readable. Explicitly verified mappings also pin
-- the organization and external identity so a changed ID cannot redirect a post.
alter table public.account_buffer_channels
  add column buffer_organization_id text,
  add column buffer_service_id text,
  add constraint account_buffer_channel_identity_complete
    check ((buffer_organization_id is null) = (buffer_service_id is null));

alter table public.posts
  add column scheduling_buffer_channel_id text,
  add column scheduling_buffer_organization_id text,
  add column scheduling_buffer_due_at timestamptz,
  add column scheduling_buffer_started_at timestamptz;

-- Hold the owner row from status validation through the existing atomic claim.
-- Distinguish an explicit retry from a worker racing with a failed dispatch.
create function public.claim_post_for_buffer_dispatch(p_post_id uuid, p_owner_id uuid, p_retry boolean)
returns table (id uuid, account_id uuid, network text, due_at timestamptz, content text, attempt_id uuid)
language plpgsql security invoker set search_path = ''
as $$
begin
  perform 1 from public.posts as post
  where post.id = p_post_id and post.owner_id = p_owner_id
    and ((select auth.uid()) = p_owner_id or current_user = 'service_role')
    and post.status = case when p_retry then 'failed' else 'approved' end
  for update;
  if not found then return; end if;
  return query select * from public.claim_post_for_scheduling(p_post_id, p_owner_id);
end;
$$;

create function public.record_buffer_dispatch_target(
  p_post_id uuid, p_owner_id uuid, p_attempt_id uuid,
  p_channel_id text, p_organization_id text, p_due_at timestamptz
)
returns void language plpgsql security invoker set search_path = ''
as $$
begin
  update public.posts
  set scheduling_buffer_channel_id = p_channel_id,
      scheduling_buffer_organization_id = p_organization_id,
      scheduling_buffer_due_at = p_due_at,
      scheduling_buffer_started_at = clock_timestamp()
  where id = p_post_id and owner_id = p_owner_id
    and ((select auth.uid()) = p_owner_id or current_user = 'service_role')
    and status = 'scheduling' and scheduling_attempt_id = p_attempt_id;
  if not found then raise exception 'Post is not held by this scheduling attempt'; end if;
end;
$$;

revoke all on function public.claim_post_for_buffer_dispatch(uuid, uuid, boolean) from public, anon;
revoke all on function public.record_buffer_dispatch_target(uuid, uuid, uuid, text, text, timestamptz) from public, anon;
grant execute on function public.claim_post_for_buffer_dispatch(uuid, uuid, boolean) to authenticated, service_role;
grant execute on function public.record_buffer_dispatch_target(uuid, uuid, uuid, text, text, timestamptz) to authenticated, service_role;
