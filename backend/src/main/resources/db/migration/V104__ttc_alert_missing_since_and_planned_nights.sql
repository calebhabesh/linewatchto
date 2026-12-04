-- TTC alerts get two columns.
--
-- missing_since: when an active alert was first missing from the feed. TTC Live Alerts sometimes
-- answers without its subway alerts for up to about 90 seconds (14 times in 30 days, often near
-- 3:05 a.m.); TtcAlertStore waits that out when a poll misses several alerts at once, and dates a
-- clearance from the first poll that missed the alert.
--
-- planned_parent_alert_id: the planned advisory a closure night belongs to ("There is no subway
-- service ..." under "There will be no subway service ..., nightly ..."). The advisory's periods name
-- each night's source ID only until the night has passed, so the link is kept on the night;
-- Alert History tells an advisory's nights inside it (TtcPlannedAdvisoryHistory).
alter table alerts add column missing_since timestamp with time zone;
alter table alerts add column planned_parent_alert_id varchar(120);

create index idx_alerts_planned_parent_alert_id
    on alerts (planned_parent_alert_id)
    where planned_parent_alert_id is not null;

-- Nights an advisory's stored periods still name.
update alerts night
set planned_parent_alert_id = period.alert_id
from alert_active_periods period
where period.source_period_id = night.source_id
  and period.alert_id <> night.id
  and period.source_period_id not in ('parent', 'fallback');

-- Nights whose advisory has since moved on to later nights: a TTC Live Alerts night (its only period
-- is its own, current one) belongs to the latest TTC Live Alerts advisory on the same stretch that
-- was listed when the night began. One that matches none stays on its own.
with nights as (
    select night.id,
           night.line_id,
           night.start_station_id,
           night.end_station_id,
           (select min(s.snapshot_time) from snapshots s where s.alert_id = night.id and s.active) as began
    from alerts night
    where night.planned_parent_alert_id is null
      and night.id like 'ttc-route-%'
      and night.source_alert_type = 'Planned'
      and night.impact_kind in ('planned-closure', 'limited-service')
      and exists (
          select 1 from alert_active_periods p
          where p.alert_id = night.id and p.source_period_id = 'parent' and p.source_current_continuous
      )
      and not exists (
          select 1 from alert_active_periods p
          where p.alert_id = night.id and p.source_period_id <> 'parent'
      )
),
advisories as (
    select n.id as night_id,
           advisory.id as advisory_id,
           row_number() over (partition by n.id order by advisory.created_at desc, advisory.id desc) as rank
    from nights n
    join alerts advisory
      on advisory.id <> n.id
     and advisory.id like 'ttc-route-%'
     and advisory.source_alert_type = 'Planned'
     and advisory.line_id = n.line_id
     and advisory.start_station_id = n.start_station_id
     and advisory.end_station_id = n.end_station_id
     and exists (
         select 1 from alert_active_periods p
         where p.alert_id = advisory.id and p.source_period_id not in ('parent', 'fallback')
     )
    where n.began is not null
      and (
          select s.active from snapshots s
          where s.alert_id = advisory.id and s.snapshot_time <= n.began + interval '5 minutes'
          order by s.snapshot_time desc, s.id desc
          limit 1
      )
)
update alerts night
set planned_parent_alert_id = a.advisory_id
from advisories a
where a.night_id = night.id
  and a.rank = 1;
