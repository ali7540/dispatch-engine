# ADR-0007: Leaflet + OpenStreetMap tiles; straight-line × detour factor instead of a routing engine (P0)

- Status: Accepted · Date: 2026-11-30 · Deciders: human

## Context
Free tier only, laptop demo, 10k moving markers on the ops map. Real road routing needs OSRM with an India extract (several GB RAM to preprocess).

## Options
| Option | Pros | Cons |
|---|---|---|
| Google Maps / Mapbox | Polished, routing APIs | Billing / API keys; usage limits |
| **Leaflet + OSM tiles, haversine × 1.35 + learned ETA** | Free, no keys, simple | Less accurate ETAs; can't show road-following paths |
| Self-hosted OSRM | Real routes | Heavy setup; stretch goal |

## Decision
Leaflet + react-leaflet 5 with canvas rendering; OSM standard tiles (attribution, light usage) via `VITE_TILE_URL`; ETA = heuristic or ML model on top of straight-line distance. OSRM is a stretch task (S3).

## Consequences
- ETAs are approximations; README states it. The ML ETA model partly compensates (learns zone/hour speed).
- OSM tile usage policy forbids heavy use; for public deployment switch to a free-tier tile provider key (👤 at deploy time).
