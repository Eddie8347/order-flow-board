import bundled from '../../src/data/hs300.json';
import { CN_ETFS } from '../../src/data/sectors';
import { fetchConstituents } from './akshare';

export interface Constituent {
  symbol: string; // 6-digit code: 600000, 000001, 300750
  name: string;
  sector: string; // Shenwan level-1 id, from the bundled list
}

/** Sector by 6-digit code, from the bundled CSI 300 list (Shenwan level 1). */
export const BUNDLED_SECTORS = new Map<string, string>(
  (bundled.members as Array<[string, string, string]>).map(([code, , sector]) => [code, sector]),
);

export function bundledMembers(): Constituent[] {
  return (bundled.members as Array<[string, string, string]>).map(([symbol, name, sector]) => ({ symbol, name, sector }));
}

/**
 * CSI 300 members: live from the CSI site (code + name), sectors from the
 * bundled list; the bundled copy when the site does not answer. The bundled
 * list is refreshed by scripts/build-hs300.py.
 */
export async function loadMembers(): Promise<{ members: Constituent[]; source: 'online' | 'bundled' }> {
  try {
    const live = await fetchConstituents();
    if (live.members.length >= 290) {
      return {
        source: 'online',
        members: live.members.map(m => ({ symbol: m.code, name: m.name, sector: BUNDLED_SECTORS.get(m.code) ?? 'other' })),
      };
    }
  } catch { /* fall through to the bundled copy */ }
  return { source: 'bundled', members: bundledMembers() };
}

export { CN_ETFS };
