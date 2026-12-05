import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { authStore } from '../src/lib/auth-store.ts';

afterEach(() => {
  cleanup();
  authStore.clear();
});

// Leaflet needs a real layout engine to draw; jsdom has none. Map pieces render as plain elements in
// component tests (the real map is covered by the Playwright tests).
vi.mock('react-leaflet', async () => {
  const React = await import('react');
  const Box = ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', { 'data-testid': 'map' }, children);
  const Nothing = () => null;
  return {
    MapContainer: Box,
    TileLayer: Nothing,
    CircleMarker: ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children),
    Tooltip: ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children),
    Polygon: Nothing,
    useMapEvents: () => null,
    useMap: () => ({
      getBounds: () => null,
      on: () => null,
      off: () => null,
      addLayer: () => null,
      removeLayer: () => null,
    }),
  };
});
