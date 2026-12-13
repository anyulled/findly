begin;

insert into auth.users (id, email) values
  ('10000000-cccc-4000-8000-000000000001', 'prompts-owner@example.invalid'),
  ('10000000-cccc-4000-8000-000000000002', 'prompts-other@example.invalid');

insert into public.accounts (id, owner_id, name, voice_prompt, networks, enabled) values
  ('20000000-cccc-4000-8000-000000000001', '10000000-cccc-4000-8000-000000000001', 'Personal', 'Account default', array['LinkedIn', 'X'], true),
  ('20000000-cccc-4000-8000-000000000002', '10000000-cccc-4000-8000-000000000001', 'Barcelona JUG', '', array['LinkedIn'], true),
  ('20000000-cccc-4000-8000-000000000003', '10000000-cccc-4000-8000-000000000002', 'Personal', '', array['LinkedIn'], false);

select set_config('request.jwt.claim.sub', '10000000-cccc-4000-8000-000000000001', true);
set local role authenticated;

insert into public.account_network_prompts (owner_id, account_id, network, prompt) values
  ('10000000-cccc-4000-8000-000000000001', '20000000-cccc-4000-8000-000000000001', 'LinkedIn', 'LinkedIn voice'),
  ('10000000-cccc-4000-8000-000000000001', '20000000-cccc-4000-8000-000000000001', 'X', 'X voice'),
  ('10000000-cccc-4000-8000-000000000001', '20000000-cccc-4000-8000-000000000002', 'LinkedIn', 'JUG voice');

insert into public.account_network_prompts (owner_id, account_id, network, prompt) values
  ('10000000-cccc-4000-8000-000000000001', '20000000-cccc-4000-8000-000000000001', 'LinkedIn', 'New LinkedIn voice')
on conflict (owner_id, account_id, network) do update set prompt = excluded.prompt;

do $$
begin
  if (select count(*) from public.account_network_prompts) <> 3 then
    raise exception 'The owner cannot read all three network prompts';
  end if;
  begin
    update public.account_network_prompts set prompt = E' \t\n ' where network = 'X';
    raise exception 'Blank prompt accepted';
  exception when check_violation then null;
  end;
  begin
    update public.account_network_prompts set network = 'Bluesky' where network = 'X';
    raise exception 'Disabled network accepted';
  exception when insufficient_privilege then null;
  end;
end;
$$;

select set_config('request.jwt.claim.sub', '10000000-cccc-4000-8000-000000000002', true);

do $$
begin
  if exists (select 1 from public.account_network_prompts) then
    raise exception 'Network prompts visible across owners';
  end if;
  delete from public.account_network_prompts;
  if found then raise exception 'Network prompts deletable across owners'; end if;
  update public.account_network_prompts set prompt = 'changed';
  if found then raise exception 'Network prompts writable across owners'; end if;
  begin
    insert into public.account_network_prompts (owner_id, account_id, network, prompt) values
      ('10000000-cccc-4000-8000-000000000002', '20000000-cccc-4000-8000-000000000001', 'LinkedIn', 'Other owner');
    raise exception 'Cross-owner account assignment accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.account_network_prompts (owner_id, account_id, network, prompt) values
      ('10000000-cccc-4000-8000-000000000002', '20000000-cccc-4000-8000-000000000003', 'LinkedIn', 'Disabled account');
    raise exception 'Disabled account accepted';
  exception when insufficient_privilege then null;
  end;
end;
$$;

select set_config('request.jwt.claim.sub', '10000000-cccc-4000-8000-000000000001', true);
delete from public.account_network_prompts
where account_id = '20000000-cccc-4000-8000-000000000001' and network = 'LinkedIn';

do $$
begin
  if (select array_agg(prompt order by prompt) from public.account_network_prompts)
     is distinct from array['JUG voice', 'X voice'] then
    raise exception 'Restoring inheritance changed another destination';
  end if;
  if (select voice_prompt from public.accounts where id = '20000000-cccc-4000-8000-000000000001')
     is distinct from 'Account default' then
    raise exception 'Restoring inheritance changed the account default';
  end if;
end;
$$;

rollback;
