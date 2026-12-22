alter table public.style_examples
  add column content_kind text not null default 'event'
  check (content_kind in ('event', 'substack'));

create or replace function public.resolve_style_example_content_kind(p_event_url text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when lower(coalesce(btrim(p_event_url), '')) ~ '^https?://([^/]+\.)?substack\.com([/?#]|$)'
      or lower(coalesce(btrim(p_event_url), '')) ~ '/api/v1/posts([?#]|$)'
    then 'substack'
    else 'event'
  end;
$$;

update public.style_examples as se
set content_kind = public.resolve_style_example_content_kind(e.event_url)
from public.posts as p
join public.events as e
  on e.owner_id = p.owner_id and e.id = p.event_id
where p.owner_id = se.owner_id
  and p.id = se.post_id;

create or replace function public.set_style_example_content_kind()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  linked_url text;
begin
  select e.event_url
  into linked_url
  from public.posts as p
  join public.events as e
    on e.owner_id = p.owner_id and e.id = p.event_id
  where p.owner_id = new.owner_id
    and p.id = new.post_id;

  if found then
    new.content_kind := public.resolve_style_example_content_kind(linked_url);
  end if;
  return new;
end;
$$;

create trigger style_examples_set_content_kind
before insert on public.style_examples
for each row execute function public.set_style_example_content_kind();

create index style_examples_content_kind_lookup_idx
  on public.style_examples (owner_id, account_id, network, language, content_kind, created_at desc);
