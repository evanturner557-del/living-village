-- Living Village persistence. Isolated in its own schema; tables are not exposed to the API.
-- All access goes through narrow SECURITY DEFINER functions keyed by a secret world token.
create schema if not exists village;

create table if not exists village.worlds (
  token uuid primary key,
  player_name text not null default 'Newcomer',
  version integer not null default 1,
  game_t integer not null default 0,
  state jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Durable village history (the world state trims its own log; this keeps everything public).
create table if not exists village.history (
  id bigserial primary key,
  token uuid not null references village.worlds(token) on delete cascade,
  event_id text not null,
  game_t integer not null,
  kind text not null,
  text text not null,
  created_at timestamptz not null default now(),
  unique (token, event_id)
);

create table if not exists village.ai_usage (
  day date not null,
  token uuid not null,
  calls integer not null default 0,
  tokens_in integer not null default 0,
  tokens_out integer not null default 0,
  cost_usd numeric(10,5) not null default 0,
  failures integer not null default 0,
  primary key (day, token)
);

alter table village.worlds enable row level security;
alter table village.history enable row level security;
alter table village.ai_usage enable row level security;
revoke all on schema village from anon, authenticated;

create or replace function public.village_create(p_token uuid, p_name text, p_state jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if pg_column_size(p_state) > 1500000 then raise exception 'state too large'; end if;
  insert into village.worlds(token, player_name, state, game_t)
  values (p_token, left(coalesce(p_name, 'Newcomer'), 40), p_state, coalesce((p_state->>'t')::int, 0))
  on conflict (token) do nothing;
  return 1;
end $$;

create or replace function public.village_load(p_token uuid)
returns table(version integer, state jsonb, updated_at timestamptz)
language sql security definer set search_path = '' stable as $$
  select w.version, w.state, w.updated_at from village.worlds w where w.token = p_token;
$$;

-- Optimistic concurrency: a stale writer (two tabs) gets an error instead of clobbering.
create or replace function public.village_save(p_token uuid, p_version integer, p_state jsonb, p_events jsonb default '[]'::jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare v integer;
begin
  if pg_column_size(p_state) > 1500000 then raise exception 'state too large'; end if;
  update village.worlds set state = p_state, version = version + 1, game_t = coalesce((p_state->>'t')::int, game_t), updated_at = now()
   where token = p_token and version = p_version returning version into v;
  if v is null then raise exception 'version conflict' using errcode = '40001'; end if;
  insert into village.history(token, event_id, game_t, kind, text)
  select p_token, e->>'id', (e->>'t')::int, e->>'kind', left(e->>'text', 500)
    from jsonb_array_elements(coalesce(p_events, '[]'::jsonb)) e
  on conflict do nothing;
  return v;
end $$;

create or replace function public.village_history(p_token uuid, p_limit integer default 200)
returns table(game_t integer, kind text, text text)
language sql security definer set search_path = '' stable as $$
  select h.game_t, h.kind, h.text from village.history h where h.token = p_token order by h.game_t desc limit least(p_limit, 500);
$$;

-- AI budget gate (service role only): per-world and global daily caps.
create or replace function public.village_ai_take(p_token uuid, p_world_cap integer default 80, p_global_cap integer default 1500)
returns boolean language plpgsql security definer set search_path = '' as $$
declare mine integer; total integer;
begin
  select coalesce(sum(calls), 0) into total from village.ai_usage where day = current_date;
  select coalesce(calls, 0) into mine from village.ai_usage where day = current_date and token = p_token;
  if total >= p_global_cap or coalesce(mine, 0) >= p_world_cap then return false; end if;
  insert into village.ai_usage(day, token, calls) values (current_date, p_token, 1)
  on conflict (day, token) do update set calls = village.ai_usage.calls + 1;
  return true;
end $$;

create or replace function public.village_ai_record(p_token uuid, p_in integer, p_out integer, p_cost numeric, p_failed boolean)
returns void language sql security definer set search_path = '' as $$
  insert into village.ai_usage(day, token, tokens_in, tokens_out, cost_usd, failures) values (current_date, p_token, p_in, p_out, p_cost, case when p_failed then 1 else 0 end)
  on conflict (day, token) do update set tokens_in = village.ai_usage.tokens_in + p_in, tokens_out = village.ai_usage.tokens_out + p_out,
    cost_usd = village.ai_usage.cost_usd + p_cost, failures = village.ai_usage.failures + excluded.failures;
$$;

create or replace function public.village_ai_stats()
returns table(day date, worlds bigint, calls bigint, tokens_in bigint, tokens_out bigint, cost_usd numeric, failures bigint)
language sql security definer set search_path = '' stable as $$
  select day, count(*), sum(calls), sum(tokens_in), sum(tokens_out), sum(cost_usd), sum(failures) from village.ai_usage group by day order by day desc limit 30;
$$;

revoke execute on function public.village_create(uuid, text, jsonb), public.village_load(uuid), public.village_save(uuid, integer, jsonb, jsonb),
  public.village_history(uuid, integer), public.village_ai_take(uuid, integer, integer), public.village_ai_record(uuid, integer, integer, numeric, boolean),
  public.village_ai_stats() from public;
grant execute on function public.village_create(uuid, text, jsonb), public.village_load(uuid), public.village_save(uuid, integer, jsonb, jsonb),
  public.village_history(uuid, integer), public.village_ai_stats() to anon, authenticated;
grant execute on function public.village_ai_take(uuid, integer, integer), public.village_ai_record(uuid, integer, integer, numeric, boolean) to service_role;
