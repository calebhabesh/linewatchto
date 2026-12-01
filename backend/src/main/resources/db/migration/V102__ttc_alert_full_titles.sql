-- TTC Live Alerts cuts a subway alert's title at the first colon after its line label
-- ("..., starting 11" for "starting 11:59 p.m."); headerText keeps the whole wording.
-- full_title stores that complete wording when the title is cut short, and stays null otherwise.
-- V103 fills it for rows already stored; ingestion writes it from then on.
alter table alerts add column full_title text;
alter table snapshots add column full_title text;
