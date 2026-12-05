// In-memory spatial index used instead of Redis GEO in the offline simulator.
// Same semantics as `GEOSEARCH ... BYRADIUS r m ASC COUNT n`: haversine distance ≤ radius, nearest first.
// (An equivalence test against real Redis lives in apps/server/test/integration/sim-grid.test.ts.)
import { haversineM, type LatLng } from '../../../server/src/domain/geo.ts';

const CELL_DEG = 0.01; // ≈ 1.1 km cells

export class GridIndex {
  private cells = new Map<string, Set<string>>();
  private where = new Map<string, { key: string; p: LatLng }>();

  private keyOf(p: LatLng): string {
    return `${Math.floor(p.lat / CELL_DEG)}:${Math.floor(p.lng / CELL_DEG)}`;
  }

  upsert(id: string, p: LatLng): void {
    const key = this.keyOf(p);
    const prev = this.where.get(id);
    if (prev && prev.key !== key) this.cells.get(prev.key)?.delete(id);
    if (!prev || prev.key !== key) {
      let cell = this.cells.get(key);
      if (!cell) this.cells.set(key, (cell = new Set()));
      cell.add(id);
    }
    this.where.set(id, { key, p });
  }

  remove(id: string): void {
    const prev = this.where.get(id);
    if (prev) this.cells.get(prev.key)?.delete(id);
    this.where.delete(id);
  }

  position(id: string): LatLng | undefined {
    return this.where.get(id)?.p;
  }

  /** Ids within radiusM of center, nearest first (ties by id), at most `count`. */
  search(center: LatLng, radiusM: number, count = Infinity): string[] {
    const dLat = radiusM / 111_320 / CELL_DEG;
    const dLng = radiusM / (111_320 * Math.cos((center.lat * Math.PI) / 180)) / CELL_DEG;
    const cLat = Math.floor(center.lat / CELL_DEG);
    const cLng = Math.floor(center.lng / CELL_DEG);
    const hits: { id: string; d: number }[] = [];
    for (let i = Math.floor(cLat - dLat) - 1; i <= Math.ceil(cLat + dLat) + 1; i++) {
      for (let j = Math.floor(cLng - dLng) - 1; j <= Math.ceil(cLng + dLng) + 1; j++) {
        for (const id of this.cells.get(`${i}:${j}`) ?? []) {
          const d = haversineM(center, this.where.get(id)!.p);
          if (d <= radiusM) hits.push({ id, d });
        }
      }
    }
    hits.sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : 1));
    return hits.slice(0, count).map((h) => h.id);
  }
}
