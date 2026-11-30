-- Cross-network My Commutes (2026-11-29).
--
-- One commute can start on one network and end on the other (Milton GO to Dundas: GO/UP to Union,
-- then Line 1). network_id 'cross' marks it; each end names its own network, and the commute
-- changes networks at one reviewed transfer point (commute/cross-network-transfers.csv), chosen
-- when the commute is saved so its route does not move when schedules change. Single-network rows
-- leave the endpoint networks null (they are network_id) and have no transfer point.
alter table saved_commutes
    add column origin_network_id varchar(24),
    add column destination_network_id varchar(24),
    add column transfer_point_id varchar(40),
    -- True when the rider picked the transfer point; false when LineWatchTO chose the fastest one,
    -- which is chosen again when the route or its trip times change.
    add column transfer_point_chosen boolean not null default false;

alter table saved_commutes
    drop constraint saved_commutes_network_check;

alter table saved_commutes
    add constraint saved_commutes_network_check check (network_id in ('ttc', 'regional', 'cross')),
    add constraint saved_commutes_endpoint_networks_check check (
        (origin_network_id is null or origin_network_id in ('ttc', 'regional'))
        and (destination_network_id is null or destination_network_id in ('ttc', 'regional'))
    ),
    add constraint saved_commutes_cross_network_check check (
        case
            when network_id = 'cross' then origin_network_id is not null
                and destination_network_id is not null
                and origin_network_id <> destination_network_id
                and transfer_point_id is not null
            else (origin_network_id is null or origin_network_id = network_id)
                and (destination_network_id is null or destination_network_id = network_id)
                and transfer_point_id is null
        end
    );
