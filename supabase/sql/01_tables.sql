-- Tables. Row Level Security is on for every table and there are no policies:
-- clients reach data only through the security definer functions.

create table if not exists rules (id int primary key check (id = 1), data jsonb not null);

create table if not exists profiles (
  id uuid primary key default gen_random_uuid(),
  handle text not null,
  commander_key text not null unique,
  created_at timestamptz not null default now());

create table if not exists identities (
  user_id uuid primary key,
  profile_id uuid not null references profiles(id));

create table if not exists attempts (
  id bigserial primary key, who uuid not null, kind text not null, at timestamptz not null default now());
create index if not exists attempts_who on attempts (who, kind, at);

create table if not exists galaxies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  join_code text not null unique,
  host_profile uuid not null,
  status text not null default 'lobby' check (status in ('lobby','active','ended')),
  sandbox boolean not null default false,
  seed text not null,
  started_at timestamptz,
  time_offset interval not null default '0',
  day int not null default 0,
  core_mult jsonb not null default '{"ember":1,"brine":1,"spore":1}',
  edict jsonb,
  winner_player uuid,
  ended_reason text,
  created_at timestamptz not null default now());

create table if not exists players (
  id uuid primary key default gen_random_uuid(),
  galaxy_id uuid not null references galaxies(id),
  profile_id uuid,
  handle text not null,
  color int,
  is_bot boolean not null default false,
  status text not null default 'lobby' check (status in ('lobby','active','exile')),
  pick jsonb,
  home_planet uuid,
  stock jsonb not null default '{"ore":0,"fuel":0,"bux":0,"ember":0,"brine":0,"spore":0,"relic":0}',
  inventory jsonb not null default '{"kits":0,"tokens":0,"trophies":[]}',
  stats jsonb not null default '{}',
  unlocked jsonb not null default '[]',
  combos_seen jsonb not null default '[]',
  tutorial jsonb not null default '{}',
  friends jsonb not null default '[]',
  spite int not null default 0,
  utopia_count int not null default 0,
  hegemony_count int not null default 0,
  hegemony_need int,
  prestige int not null default 0,
  steward_on boolean not null default true,
  billboard text,
  last_seen_at timestamptz,
  joined_day int not null default 1);
create index if not exists players_galaxy on players (galaxy_id);
create unique index if not exists players_profile on players (galaxy_id, profile_id) where profile_id is not null;

create table if not exists planets (
  id uuid primary key default gen_random_uuid(),
  galaxy_id uuid not null references galaxies(id),
  name text not null,
  type text not null check (type in ('forge','tide','bloom')),
  founder_player uuid not null,
  owner_player uuid not null,
  seat int not null,
  founded_day int not null default 1,
  shelter_broken boolean not null default false,
  x numeric not null, y numeric not null,
  structures jsonb not null default '{}',
  stations jsonb not null default '{}',
  burners jsonb not null default '{}',
  wonders int not null default 0,
  militia numeric not null default 0,
  garrison numeric not null default 0,
  unrest int not null default 0,
  combos jsonb not null default '[]',
  offline jsonb not null default '{}');
create index if not exists planets_galaxy on planets (galaxy_id);

create table if not exists nodes (
  id uuid primary key default gen_random_uuid(),
  galaxy_id uuid not null references galaxies(id),
  kind text not null,
  site int,
  planet_id uuid,
  x numeric not null, y numeric not null,
  active boolean not null default false,
  rate jsonb not null default '{}',
  pool jsonb not null default '{}',
  owed jsonb not null default '{}',
  outpost_owner uuid,
  outpost_level int not null default 0);
create index if not exists nodes_galaxy on nodes (galaxy_id);

create table if not exists builds (
  id uuid primary key default gen_random_uuid(),
  galaxy_id uuid not null,
  planet_id uuid,
  node_id uuid,
  player_id uuid not null,
  kind text not null,
  key text not null,
  qty int not null default 1,
  paid jsonb not null default '{}',
  start_at timestamptz not null,
  done_at timestamptz not null);
create index if not exists builds_galaxy on builds (galaxy_id);

create table if not exists fleets (
  id uuid primary key default gen_random_uuid(),
  galaxy_id uuid not null,
  owner_player uuid not null,
  ships jsonb not null default '{}',
  cargo jsonb not null default '{}',
  status text not null default 'docked' check (status in ('docked','outbound','returning')),
  loc_kind text, loc_id uuid,
  origin jsonb, target jsonb,
  mission text,
  options jsonb not null default '{}',
  depart_at timestamptz, arrive_at timestamptz);
create index if not exists fleets_galaxy on fleets (galaxy_id, status);

create table if not exists crates (
  id uuid primary key default gen_random_uuid(),
  galaxy_id uuid not null,
  player_id uuid not null,
  day int not null,
  contents jsonb not null,
  breakdown jsonb,
  opened_at timestamptz);
create index if not exists crates_player on crates (player_id, opened_at);

create table if not exists offers (
  id uuid primary key default gen_random_uuid(),
  galaxy_id uuid not null,
  maker_player uuid not null,
  give jsonb not null, want jsonb not null,
  lots_left int not null,
  note text,
  private_to uuid,
  steward boolean not null default false,
  status text not null default 'open' check (status in ('open','filled','cancelled','expired')),
  created_at timestamptz not null,
  expires_at timestamptz not null);
create index if not exists offers_galaxy on offers (galaxy_id, status);

create table if not exists fills (
  id bigserial primary key, galaxy_id uuid not null, offer_id uuid, maker uuid, taker uuid,
  give jsonb, want jsonb, lots int, private boolean, at timestamptz);

create table if not exists embargoes (
  galaxy_id uuid not null, from_player uuid not null, to_player uuid not null, since timestamptz not null,
  primary key (from_player, to_player));

create table if not exists pacts (
  id bigserial primary key, galaxy_id uuid not null, from_player uuid not null, to_player uuid not null, until timestamptz not null);

create table if not exists bounties (
  id uuid primary key default gen_random_uuid(),
  galaxy_id uuid not null, poster uuid not null, target uuid not null, pot int not null);

create table if not exists gifts (
  id uuid primary key default gen_random_uuid(),
  galaxy_id uuid not null,
  from_player uuid not null, shown_from uuid, to_player uuid not null,
  item text not null, disguise text, wrapper int not null default 0, note text,
  payload jsonb,
  status text not null default 'flying' check (status in ('flying','inbox','opened','returning','returned','bounced','crumbled')),
  origin jsonb, target jsonb,
  sent_at timestamptz, arrive_at timestamptz, auto_open_at timestamptz,
  scan_result text,
  held_by jsonb not null default '[]');
create index if not exists gifts_galaxy on gifts (galaxy_id, status);

create table if not exists effects (
  id bigserial primary key,
  galaxy_id uuid not null,
  target_kind text not null, target_id uuid,
  key text not null, value jsonb,
  source_player uuid,
  expires_at timestamptz, drops_left int);
create index if not exists effects_target on effects (galaxy_id, target_id, key);

create table if not exists messages (
  id bigserial primary key, galaxy_id uuid not null, channel text not null,
  from_player uuid not null, to_player uuid, body text not null, at timestamptz not null);
create index if not exists messages_galaxy on messages (galaxy_id, id desc);

create table if not exists news (
  id bigserial primary key, galaxy_id uuid not null, at timestamptz not null, day int,
  kind text not null, audience uuid, headline text not null, data jsonb);
create index if not exists news_galaxy on news (galaxy_id, id desc);

create table if not exists votes (
  galaxy_id uuid not null, round int not null, player_id uuid not null, choice text not null,
  primary key (galaxy_id, round, player_id));

create table if not exists timeline (
  seq bigserial primary key, galaxy_id uuid not null, due_at timestamptz not null,
  kind text not null, ref uuid, done_at timestamptz);
create index if not exists timeline_due on timeline (galaxy_id, due_at, seq) where done_at is null;

do $$
declare t text;
begin
  foreach t in array array['rules','profiles','identities','attempts','galaxies','players','planets','nodes','builds','fleets',
    'crates','offers','fills','embargoes','pacts','bounties','gifts','effects','messages','news','votes','timeline'] loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

insert into rules (id, data) values (1, $rules$/*RULES_JSON*/$rules$::jsonb)
on conflict (id) do update set data = excluded.data;
