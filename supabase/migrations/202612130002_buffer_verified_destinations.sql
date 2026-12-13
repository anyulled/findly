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

-- Every claim, including one made by a rolling-back client, starts without
-- evidence from the previous attempt. Queue-based posts have no fixed due time.
create function public.clear_buffer_dispatch_target()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  new.scheduling_buffer_channel_id := null;
  new.scheduling_buffer_organization_id := null;
  new.scheduling_buffer_due_at := null;
  new.scheduling_buffer_started_at := null;
  return new;
end;
$$;
revoke all on function public.clear_buffer_dispatch_target() from public, anon, authenticated;
create trigger clear_previous_buffer_dispatch_target
before update of scheduling_attempt_id on public.posts
for each row when (old.scheduling_attempt_id is distinct from new.scheduling_attempt_id)
execute function public.clear_buffer_dispatch_target();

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
    and p_retry is not null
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
  if nullif(btrim(p_channel_id), '') is null or nullif(btrim(p_organization_id), '') is null then
    raise exception 'Missing Buffer destination';
  end if;
  update public.posts
  set scheduling_buffer_channel_id = p_channel_id,
      scheduling_buffer_organization_id = p_organization_id,
      scheduling_buffer_due_at = p_due_at,
      scheduling_buffer_started_at = clock_timestamp()
  where id = p_post_id and owner_id = p_owner_id
    and ((select auth.uid()) = p_owner_id or current_user = 'service_role')
    and status = 'scheduling' and scheduling_attempt_id = p_attempt_id
    and scheduling_buffer_started_at is null;
  if not found then raise exception 'Post is not held by this scheduling attempt'; end if;
end;
$$;

revoke all on function public.claim_post_for_buffer_dispatch(uuid, uuid, boolean) from public, anon;
revoke all on function public.record_buffer_dispatch_target(uuid, uuid, uuid, text, text, timestamptz) from public, anon;
grant execute on function public.claim_post_for_buffer_dispatch(uuid, uuid, boolean) to authenticated, service_role;
grant execute on function public.record_buffer_dispatch_target(uuid, uuid, uuid, text, text, timestamptz) to authenticated, service_role;

-- Keep pending posts out of both the batch and the final atomic claim if a
-- source has since removed just this network. Empty arrays inherit all networks.
create or replace function public.list_approved_posts_for_dispatch(
  p_owner_id uuid,
  p_event_id uuid default null,
  p_limit integer default 50
)
returns table (id uuid)
language sql
security invoker
set search_path = ''
as $$
  select post.id
  from public.posts as post
  join public.events as event
    on event.owner_id = post.owner_id and event.id = post.event_id
  join public.accounts as account
    on account.owner_id = post.owner_id and account.id = post.account_id
  where account.enabled = true
    and post.owner_id = p_owner_id
    and ((select auth.uid()) = p_owner_id or current_user = 'service_role')
    and post.status = 'approved'
    and post.buffer_post_id is null
    and (p_event_id is null or post.event_id = p_event_id)
    and (event.source_id is null or exists (
      select 1 from public.source_accounts as link
      where link.owner_id = post.owner_id
        and link.source_id = event.source_id
        and link.account_id = post.account_id
        and (coalesce(cardinality(link.networks), 0) = 0 or post.network = any (link.networks))
    ))
  order by post.due_at, post.id
  limit greatest(1, least(coalesce(p_limit, 50), 50));
$$;

revoke all on function public.list_approved_posts_for_dispatch(uuid, uuid, integer) from public, anon;
grant execute on function public.list_approved_posts_for_dispatch(uuid, uuid, integer) to authenticated, service_role;

-- The claim is the authorization point for dispatch. A source association
-- removed after listing but before the claim must not permit a send. Once a
-- claim has succeeded, later source edits do not revoke an in-flight request.
create or replace function public.claim_post_for_scheduling(p_post_id uuid, p_owner_id uuid)
returns table (id uuid, account_id uuid, network text, due_at timestamptz, content text, attempt_id uuid)
language sql
security invoker
set search_path = ''
as $$
  update public.posts as post
  set status = 'scheduling', last_error = null, scheduling_attempt_id = pg_catalog.gen_random_uuid()
  where post.id = p_post_id and post.owner_id = p_owner_id
    and ((select auth.uid()) = p_owner_id or current_user = 'service_role')
    and post.status in ('approved', 'failed') and post.buffer_post_id is null
    and exists (
      select 1 from public.events as event
      join public.accounts as account
        on account.owner_id = post.owner_id and account.id = post.account_id
      where event.owner_id = post.owner_id and event.id = post.event_id
        and account.enabled = true
        and (event.source_id is null or exists (
          select 1 from public.source_accounts as link
          where link.owner_id = post.owner_id
            and link.source_id = event.source_id
            and link.account_id = post.account_id
            and (coalesce(cardinality(link.networks), 0) = 0 or post.network = any (link.networks))
        ))
    )
  returning post.id, post.account_id, post.network, post.due_at, post.content, post.scheduling_attempt_id;
$$;
