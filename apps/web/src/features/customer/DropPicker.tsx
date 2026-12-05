// Delivery location: click the map to drop the pin, type the address the rider will see after accepting.
import { useState } from 'react';
import { CircleMarker, useMapEvents } from 'react-leaflet';
import { MapBase } from '../../components/index.ts';
import { CITY_CENTER, toLeaflet, type LatLng } from '../../lib/geo.ts';
import { cartStore, useCart } from './cart-store.ts';

function ClickToPlace({ onPick }: { onPick: (p: LatLng) => void }) {
  useMapEvents({ click: (e) => onPick({ lat: e.latlng.lat, lng: e.latlng.lng }) });
  return null;
}

export function DropPicker() {
  const { drop } = useCart();
  const [address, setAddress] = useState(drop?.address ?? '');
  const point = drop?.point ?? CITY_CENTER;

  return (
    <section aria-labelledby="drop-heading" className="grid gap-3 rounded-xl border border-line bg-surface p-4">
      <h2 id="drop-heading" className="font-semibold">
        Deliver to
      </h2>
      <p className="text-sm text-muted">Click the map to place the pin at your door.</p>
      <MapBase center={point} zoom={13} className="h-64 w-full rounded-lg">
        <ClickToPlace onPick={(p) => cartStore.setDrop({ point: p, address })} />
        <CircleMarker center={toLeaflet(point)} radius={9} pathOptions={{ color: '#c2410c', fillOpacity: 0.8 }} />
      </MapBase>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">Address (flat, building, landmark)</span>
        <input
          value={address}
          maxLength={200}
          onChange={(e) => {
            setAddress(e.target.value);
            cartStore.setDrop({ point, address: e.target.value });
          }}
          className="rounded-lg border border-line px-3 py-2"
          placeholder="e.g. Flat 4B, Lake View Apartments, near the temple"
        />
      </label>
    </section>
  );
}
