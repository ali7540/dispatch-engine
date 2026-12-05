// Shares the rider's position with the server while on shift (POST /rider/location, API §6).
//  - 'gps': the browser Geolocation API (asks permission; denial is shown, not hidden),
//  - 'simulate' (dev/demo): moves toward the current target at riding speed, so the whole flow can be
//    tried from a laptop. The server applies the same validation to both (accuracy, speed, freshness).
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../../lib/api-client.ts';
import { CITY_CENTER, type LatLng } from '../../lib/geo.ts';
import { southOf, stepToward } from './movement.ts';

export type ShareMode = 'off' | 'gps' | 'simulate';

const SEND_EVERY_MS = 3000; // well under the 1/s rate limit (API §1.6), fresh enough for dispatch (GPS ≤ 30 s)
const SIM_SPEED_MPS = 7; // ≈ 25 km/h city riding
const SIM_TICK_MS = 2000;

export interface LocationSharing {
  position: LatLng | null;
  lastSentAt: number | null;
  error: string | null;
}

async function send(p: LatLng, accuracyM: number, speedMps?: number): Promise<string | null> {
  try {
    await api.post('/rider/location', {
      lat: p.lat,
      lng: p.lng,
      accuracyM,
      ...(speedMps !== undefined ? { speedMps } : {}),
      recordedAt: new Date().toISOString(),
    });
    return null;
  } catch (e) {
    return e instanceof ApiError ? e.message : 'Could not send location';
  }
}

export function useLocationSharing(mode: ShareMode, target: LatLng | null): LocationSharing {
  const [state, setState] = useState<LocationSharing>({ position: null, lastSentAt: null, error: null });
  const targetRef = useRef(target);
  targetRef.current = target;
  const posRef = useRef<LatLng | null>(null);

  useEffect(() => {
    if (mode !== 'gps') return;
    if (!('geolocation' in navigator)) {
      setState((s) => ({ ...s, error: 'This browser cannot share location' }));
      return;
    }
    let lastSent = 0;
    const id = navigator.geolocation.watchPosition(
      async (pos) => {
        const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        posRef.current = p;
        setState((s) => ({ ...s, position: p }));
        if (Date.now() - lastSent < SEND_EVERY_MS) return;
        lastSent = Date.now();
        const speed = pos.coords.speed;
        const error = await send(p, pos.coords.accuracy, speed != null && speed >= 0 ? speed : undefined);
        setState((s) => ({ ...s, lastSentAt: Date.now(), error }));
      },
      (err) =>
        setState((s) => ({
          ...s,
          error:
            err.code === err.PERMISSION_DENIED
              ? 'Location permission denied. Allow location for this site to receive orders.'
              : 'Waiting for a GPS fix…',
        })),
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [mode]);

  useEffect(() => {
    if (mode !== 'simulate') return;
    const tick = async () => {
      const goal = targetRef.current;
      const from = posRef.current ?? southOf(goal ?? CITY_CENTER, 800);
      const p = goal ? stepToward(from, goal, (SIM_SPEED_MPS * SIM_TICK_MS) / 1000) : from;
      posRef.current = p;
      const error = await send(p, 8, goal ? SIM_SPEED_MPS : 0);
      setState({ position: p, lastSentAt: Date.now(), error });
    };
    void tick();
    const id = setInterval(tick, SIM_TICK_MS);
    return () => clearInterval(id);
  }, [mode]);

  return state;
}
