// Live riders on the ops map (T27, frontend.md map rules):
//  - the server streams `ops:riders-snapshot` (≤ 5000 riders, viewport only, 1/s) after we send `ops:viewport`,
//  - riders are drawn as canvas circle markers that are reused and moved, not re-created,
//  - redraws are throttled to 2/s, so 10k simulated riders keep the map responsive (AC1).
import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { useMap } from 'react-leaflet';
import { OpsRidersSnapshot, SOCKET_EVENTS, type RiderLiveStatus } from '@de/shared';
import { useSocketEvent } from '../../lib/realtime.ts';
import { getSocket } from '../../lib/socket.ts';

// Validated with the dataviz palette checker: adjacent pairs separable under colour-blindness (ΔE ≥ 14).
// OFFLINE is deliberately grey; the legend names every colour.
export const RIDER_COLORS: Record<RiderLiveStatus, string> = {
  IDLE: '#059669',
  RESERVED: '#7c3aed',
  BUSY: '#ea580c',
  OFFLINE: '#a8a29e',
};

const REDRAW_MS = 500; // ≤ 2 redraws per second (frontend.md)
const VIEWPORT_DEBOUNCE_MS = 300;

export function RidersLayer({
  onSelect,
  onCount,
}: {
  onSelect: (riderId: string) => void;
  onCount: (n: number) => void;
}) {
  const map = useMap();
  const latest = useRef<OpsRidersSnapshot | null>(null);
  const select = useRef(onSelect);
  select.current = onSelect;

  useSocketEvent(SOCKET_EVENTS.opsRidersSnapshot, OpsRidersSnapshot, (s) => {
    latest.current = s;
  });

  // Tell the server what we are looking at, now and after every pan/zoom (debounced).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const send = () => {
      const b = map.getBounds?.();
      if (!b) return;
      getSocket().emit(SOCKET_EVENTS.opsViewport, { bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] });
    };
    const onMove = () => {
      clearTimeout(timer);
      timer = setTimeout(send, VIEWPORT_DEBOUNCE_MS);
    };
    send();
    map.on('moveend', onMove);
    getSocket().on('connect', send);
    return () => {
      clearTimeout(timer);
      map.off('moveend', onMove);
      getSocket().off('connect', send);
    };
  }, [map]);

  // Draw loop: apply the newest snapshot at most every REDRAW_MS, reusing markers by rider id.
  useEffect(() => {
    const renderer = L.canvas({ padding: 0.2 });
    const group = L.layerGroup();
    map.addLayer(group);
    const markers = new Map<string, L.CircleMarker>();
    let drawn: OpsRidersSnapshot | null = null;

    const id = setInterval(() => {
      const snap = latest.current;
      if (!snap || snap === drawn) return;
      drawn = snap;
      const seen = new Set<string>();
      for (const r of snap.riders) {
        seen.add(r.id);
        const color = RIDER_COLORS[r.status];
        const m = markers.get(r.id);
        if (m) {
          m.setLatLng([r.lat, r.lng]);
          if (m.options.color !== color) m.setStyle({ color, fillColor: color });
        } else {
          const marker = L.circleMarker([r.lat, r.lng], {
            renderer,
            radius: 4,
            weight: 1,
            color,
            fillColor: color,
            fillOpacity: 0.85,
          });
          marker.on('click', () => select.current(r.id));
          markers.set(r.id, marker);
          group.addLayer(marker);
        }
      }
      for (const [riderId, m] of markers) {
        if (!seen.has(riderId)) {
          group.removeLayer(m);
          markers.delete(riderId);
        }
      }
      onCount(snap.riders.length);
    }, REDRAW_MS);

    return () => {
      clearInterval(id);
      map.removeLayer(group);
    };
  }, [map, onCount]);

  return null;
}
