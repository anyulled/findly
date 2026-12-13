create table public.account_network_prompts (
  owner_id uuid not null,
  account_id uuid not null,
  network text not null check (network in ('LinkedIn', 'X', 'Bluesky')),
  prompt text not null check (prompt ~ '[^[:space:]]' and char_length(prompt) <= 2000),
  updated_at timestamptz not null default now(),
  primary key (owner_id, account_id, network),
  foreign key (owner_id, account_id) references public.accounts (owner_id, id) on delete cascade
);

create trigger account_network_prompts_updated_at
before update on public.account_network_prompts
for each row execute function public.set_updated_at();

alter table public.account_network_prompts enable row level security;

revoke all on public.account_network_prompts from anon, authenticated;
grant select, insert, update, delete on public.account_network_prompts to authenticated;
grant select on public.account_network_prompts to service_role;

create policy "Owners manage their network prompts"
on public.account_network_prompts for all to authenticated
using ((select auth.uid()) = owner_id)
with check (
  (select auth.uid()) = owner_id
  and exists (
    select 1
    from public.accounts
    where accounts.owner_id = account_network_prompts.owner_id
      and accounts.id = account_network_prompts.account_id
      and accounts.enabled
      and account_network_prompts.network = any (accounts.networks)
  )
);
