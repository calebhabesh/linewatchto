-- My Commutes routing model (2026-11-29).
--
-- A rider may route a TTC commute through one station of their choice (the transfer they use,
-- or the side of the Line 1 loop they ride). Null keeps the default route.
alter table saved_commutes add column via_station_id varchar(80);

-- In-station walking links from the TTC GTFS pathways.txt (same OGL-Toronto archive as the
-- schedule). Platform-to-platform transfer walks are computed from these per import. Pathway
-- nodes (stairs, fare gates, generic nodes) are not rapid-transit stops, so stop ids carry no
-- foreign key; rows go with their import.
create table gtfs_pathways (
    import_id bigint not null references gtfs_schedule_imports(id) on delete cascade,
    pathway_id varchar(120) not null,
    from_stop_id varchar(120) not null,
    to_stop_id varchar(120) not null,
    pathway_mode smallint not null,
    is_bidirectional boolean not null,
    traversal_seconds integer,
    length_meters numeric(9, 2),
    primary key (import_id, pathway_id)
);

-- Set once an import has read pathways.txt (an archive without the file still counts as read).
-- Imports made before this column re-import once so their transfer walks are available.
alter table gtfs_schedule_imports add column pathways_available boolean not null default false;
