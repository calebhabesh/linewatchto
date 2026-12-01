-- Fills alerts.full_title from each stored TTC Live Alerts payload, by the rule
-- TtcAlertTitles.fullTitle applies at ingestion (TtcAlertFullTitleBackfillIntegrationTest
-- checks the two agree): headerText without its line label, when the title is a shorter
-- leading part of it that ends on a word boundary and the rest adds words.
with payloads as (
    select a.id,
           btrim(regexp_replace(a.title, '[[:space:]' || chr(160) || ']+', ' ', 'g')) as cut_title,
           btrim(regexp_replace(
               coalesce(a.raw_payload::jsonb ->> 'headerText', ''),
               '[[:space:]' || chr(160) || ']+', ' ', 'g'
           )) as header
    from alerts a
    where a.id like 'ttc-route-%'
      and a.title is not null
      and a.raw_payload is json object
),
unlabelled as (
    select p.id,
           p.cut_title,
           case
               when starts_with(p.header, p.cut_title) then p.header
               when position(':' in p.header) between 1 and 80
                   and starts_with(btrim(substr(p.header, position(':' in p.header) + 1)), p.cut_title)
                   then btrim(substr(p.header, position(':' in p.header) + 1))
           end as full_text
    from payloads p
    where p.cut_title <> ''
      and length(p.header) > length(p.cut_title)
),
completed as (
    select u.id, u.full_text
    from unlabelled u
    where u.full_text is not null
      and length(u.full_text) > length(u.cut_title)
      and not (
          substr(u.full_text, length(u.cut_title) + 1, 1) ~ '^[[:alnum:]]$'
          and right(u.cut_title, 1) ~ '^[[:alnum:]]$'
      )
      and substr(u.full_text, length(u.cut_title) + 1) ~ '[[:alnum:]]'
)
update alerts a
set full_title = c.full_text
from completed c
where a.id = c.id;

-- A snapshot shows the complete wording only when it records the same TTC revision
-- (title and lastUpdated) as the stored payload; earlier revisions keep their title.
update snapshots s
set full_title = a.full_title
from alerts a
where s.alert_id = a.id
  and a.full_title is not null
  and btrim(s.title) = btrim(a.title)
  and s.source_updated_at is not distinct from a.source_updated_at;
