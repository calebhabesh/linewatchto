-- Plan 18 N2: Alert History for notices. TTC surface notices and GO/UP Service Notices are
-- recorded as the Service Notices panels list them: an append-only event per opening, update and
-- confirmed clear. Rail alert history (snapshots, regional_alert_snapshots) is unchanged, and no
-- rail reader (reliability derivation, push catch-up) reads these tables.

-- When each network's notice history began; absent until its first recorded poll.
create table notice_history_networks (
  network varchar(16) primary key,
  recording_started_at timestamp with time zone not null,
  check (network in ('ttc', 'regional'))
);

create table notice_history_events (
  id bigint primary key,
  network varchar(16) not null,
  -- The panel's notice ID when the event was recorded. An occurrence keeps its identity when the
  -- panel's ID for it changes (a merged variant appears or goes); notice_history_open holds the
  -- current one.
  notice_key text not null,
  -- The id of the occurrence's opening event (equal to id on that row).
  occurrence_id bigint not null,
  state varchar(16) not null,
  happened_at timestamp with time zone not null,
  source_system varchar(40) not null,
  source_id text not null,
  mode varchar(16) not null,
  route_type text,
  category text,
  timing varchar(16),
  title text not null,
  description text not null default '',
  location text not null default '',
  effect text,
  cause text,
  direction text,
  route_ids jsonb not null default '[]'::jsonb,
  stops jsonb not null default '[]'::jsonb,
  active_period_start timestamp with time zone,
  active_period_end timestamp with time zone,
  source_updated_at timestamp with time zone,
  url text,
  fingerprint varchar(64) not null,
  -- Listed when this network's recording began: no opening time or duration is known.
  before_history boolean not null default false,
  check (network in ('ttc', 'regional')),
  check (state in ('opened', 'updated', 'cleared')),
  check (mode in ('rail', 'surface')),
  check (timing is null or timing in ('live', 'planned'))
);

create sequence notice_history_events_id_seq owned by notice_history_events.id;

create index idx_notice_history_events_network_time
  on notice_history_events (network, happened_at desc, id desc);
create index idx_notice_history_events_occurrence
  on notice_history_events (occurrence_id);

-- One row per open occurrence, so a poll never searches the event log for "latest row per key".
create table notice_history_open (
  occurrence_id bigint primary key,
  network varchar(16) not null,
  notice_key text not null,
  -- Every panel ID this occurrence answers to (its own, merged variants, a GTFS-RT twin).
  member_keys jsonb not null,
  fingerprint varchar(64) not null,
  source_system varchar(40) not null,
  first_missed_at timestamp with time zone,
  missed_polls integer not null default 0,
  unique (network, notice_key),
  check (network in ('ttc', 'regional'))
);
