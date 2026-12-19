# Credits and third-party notices

LineWatchTO is an independent, unofficial project. It is not affiliated with, endorsed by, or operated by TTC, Metrolinx, the City of Toronto, or any other transit agency it names.

## Schematic maps

The project author drew both schematic maps in Inkscape for LineWatchTO, adapting the following visual references for interactive application rendering:

| LineWatchTO artwork | Reference and credit |
| --- | --- |
| TTC subway/LRT schematic, its SVG geometry, and generated raster planes | [Toronto Transit Commission: Line 1 route map](https://www.ttc.ca/routes-and-schedules/1/0) |
| GO/UP regional rail schematic, its SVG geometry, and generated raster planes | [Metrolinx: GO system map](https://assets.metrolinx.com/image/upload/v1695737837/Images/GO/system-map.png) |

These are authored recreations, not official map publications. They are schematic and not to scale. The README screenshots show those drawings in the running application. Referenced designs, transit names, wordmarks, and logos belong to their respective owners; the project's MIT license does not grant rights to those third-party elements. The author has chosen to include the drawings with these credits.

## Transit agency logos

Station details show each connecting agency's logo beside its name, only to identify that agency. The logos are trademarks of their owners, the MIT license does not cover them, and their use does not imply endorsement. Copied 2026-12-19 into `frontend/public/assets/linewatch/connections/`; each was cropped to its artwork, with other changes noted.

| File | Agency | Copied from |
| --- | --- | --- |
| `ttc.svg` | Toronto Transit Commission | [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Logo_of_the_Toronto_Transit_Commission.svg), uncropped |
| `yrt.svg` | York Region Transit | [ttc.ca station-page icon](https://cdn.ttc.ca/-/media/Project/TTC/DevProto/Icons/Station-Info-Icons/yrt.svg), frame removed |
| `miway.svg` | MiWay | [mississauga.ca](https://www.mississauga.ca/miway-transit/) |
| `brampton-transit.svg` | Brampton Transit | [ttc.ca station-page icon](https://cdn.ttc.ca/-/media/Project/TTC/DevProto/Icons/Station-Info-Icons/brampton-transit.svg), frame removed |
| `ontario-northland.svg` | Ontario Northland | [ontarionorthland.ca](https://ontarionorthland.ca/en), symbol only |
| `durham-region-transit.svg` | Durham Region Transit | [durhamregiontransit.com](https://www.durhamregiontransit.com/) |
| `burlington-transit.png` | Burlington Transit | [burlington.ca](https://www.burlington.ca/transit), resized |
| `oakville-transit.svg` | Oakville Transit | [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Oakville_Transit_logo.svg), symbol only |
| `milton-transit.svg` | Milton Transit | [milton.ca](https://www.milton.ca/parking-transportation/transit/) |
| `hsr.png` | Hamilton Street Railway | [Wikipedia](https://en.wikipedia.org/wiki/File:Hamilton_Street_Railway_(logo).png), resized |
| `barrie-transit.png` | Barrie Transit | [barrie.ca](https://www.barrie.ca/services-payments/transportation-parking/barrie-transit), background removed, resized |
| `grand-river-transit.svg` | Grand River Transit | [grt.ca](https://www.grt.ca/) |
| `guelph-transit.png` | Guelph Transit | [guelph.ca](https://guelph.ca/wp-content/uploads/GuelphTransitLogo.jpg), resized |

## Transit data

Contains information licensed under the Open Government Licence – Toronto.

That attribution applies to the [TTC GTFS Realtime dataset](https://open.toronto.ca/dataset/ttc-gtfs-realtime-gtfs-rt/) and identified Toronto open-data schedule/geographic inputs under the [Toronto open-data licence](https://open.toronto.ca/open-data-licence/). It does not apply to TTC Live Alerts or TTC website content.

Contains Metrolinx Open Data.

GO and UP schedule/geographic inputs are identified in the [geographic coverage manifest](docs/geographic-map-coverage-manifest.json). Consult [Metrolinx's open-data page](https://www.metrolinx.com/en/about-us/open-data) and the applicable source terms. A registered API integration has its own terms; a public schedule licence does not establish the terms for every API response.

The committed alert/parser examples are authored synthetic test data. Raw downloaded provider responses and local credentials are excluded from the publication candidate.

## Fonts and software

Bundled fonts retain the notices in [frontend/public/assets/fonts](frontend/public/assets/fonts/README.md): SIL Open Font License notices, the GUST Font License, Fontshare credits, and readable original embedded notices.

Dependencies retain their own licences. The MIT license at the repository root covers project code and original documentation; it does not replace dependency licences, font notices, source-data terms, or third-party artwork and trademark rights.
