-- Verify style_examples content_kind classification, trigger assignment,
-- check constraint, and owner RLS isolation.
begin;

insert into auth.users (id, email) values
  ('10000000-dddd-4000-8000-000000000001', 'examples-owner@example.invalid'),
  ('10000000-dddd-4000-8000-000000000002', 'examples-other@example.invalid');

insert into public.accounts (id, owner_id, name, voice_prompt, networks, enabled) values
  ('20000000-dddd-4000-8000-000000000001', '10000000-dddd-4000-8000-000000000001', 'Personal', 'Cercano', array['LinkedIn', 'X'], true);

insert into public.events (id, owner_id, title, starts_at, event_url, detected_language) values
  ('30000000-dddd-4000-8000-000000000001', '10000000-dddd-4000-8000-000000000001', 'Meetup Luma', '2099-01-10 18:00+00', 'https://lu.ma/bcn-event', 'es'),
  ('30000000-dddd-4000-8000-000000000002', '10000000-dddd-4000-8000-000000000001', 'Substack Podcast', '2026-12-21 08:00+00', 'https://etsideusnondaretur.substack.com/p/unamuno', 'es'),
  ('30000000-dddd-4000-8000-000000000003', '10000000-dddd-4000-8000-000000000001', 'Custom Domain Substack', '2026-12-22 08:00+00', 'https://newsletter.example.com/api/v1/posts', 'es');

insert into public.posts (id, owner_id, event_id, account_id, network, lead_days, due_at, language, content, status) values
  ('40000000-dddd-4000-8000-000000000001', '10000000-dddd-4000-8000-000000000001', '30000000-dddd-4000-8000-000000000001', '20000000-dddd-4000-8000-000000000001', 'X', 1, '2099-01-09 12:00+00', 'es', 'Post evento', 'review'),
  ('40000000-dddd-4000-8000-000000000002', '10000000-dddd-4000-8000-000000000001', '30000000-dddd-4000-8000-000000000002', '20000000-dddd-4000-8000-000000000001', 'X', 1, '2026-12-22 12:00+00', 'es', 'Post substack', 'review'),
  ('40000000-dddd-4000-8000-000000000003', '10000000-dddd-4000-8000-000000000001', '30000000-dddd-4000-8000-000000000003', '20000000-dddd-4000-8000-000000000001', 'LinkedIn', 1, '2026-12-22 12:00+00', 'es', 'Post custom substack', 'review');

select set_config('request.jwt.claim.sub', '10000000-dddd-4000-8000-000000000001', true);
set local role authenticated;

select public.approve_post('40000000-dddd-4000-8000-000000000001', 'Post evento aprobado');
select public.approve_post('40000000-dddd-4000-8000-000000000002', 'Post substack aprobado');
select public.approve_post('40000000-dddd-4000-8000-000000000003', 'Post custom substack aprobado');

do $$
begin
  if (select content_kind from public.style_examples where post_id = '40000000-dddd-4000-8000-000000000001') <> 'event' then
    raise exception 'Expected event content_kind for Luma event';
  end if;
  if (select content_kind from public.style_examples where post_id = '40000000-dddd-4000-8000-000000000002') <> 'substack' then
    raise exception 'Expected substack content_kind for substack.com post';
  end if;
  if (select content_kind from public.style_examples where post_id = '40000000-dddd-4000-8000-000000000003') <> 'substack' then
    raise exception 'Expected substack content_kind for /api/v1/posts post';
  end if;

  begin
    update public.style_examples
    set content_kind = 'invalid'
    where post_id = '40000000-dddd-4000-8000-000000000001';
    raise exception 'Invalid content_kind accepted';
  exception when check_violation then null;
  end;
end;
$$;

select set_config('request.jwt.claim.sub', '10000000-dddd-4000-8000-000000000002', true);

do $$
begin
  if exists (select 1 from public.style_examples) then
    raise exception 'Style examples visible across owners';
  end if;
end;
$$;

rollback;
