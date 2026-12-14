import type { AssetSeries, Candle, MarketData } from '../../src/data/types';
import { BAR, CN_SESSION_SLOTS, cnMarketOpen, cnSessionOf, cnSlot, shDate } from '../../src/data/time';

/**
 * Turns what the server has collected per stock into the market file the
 * board reads: the latest session's bars, the previous session (for levels),
 * the previous close, and the usual volume of each 5-minute slot (for
 * relative volume). A-shares have no single-stock option walls, so levels
 * come from volume shelves (see flow.ts); options is always null here.
 */
export const SESSION_SLOTS = CN_SESSION_SLOTS; // 24 morning + 24 afternoon bars
const PRIOR_SESSIONS_FOR_VOLUME = 4;

export interface SymbolState {
  symbol: string;
  name: string;
  sector: string;
  group: 'hs300' | 'etf';
  /** 5-minute bars, oldest first, up to about a week. Bar times are bar starts. */
  bars: Candle[];
  /** Today's net main-force inflow, yuan (akshare fund flow). */
  netInflow?: number | null;
  error?: string;
}

const dateOf = (t: number) => shDate(t).date;
/** Prices come as floats: seven significant digits is plenty, and halves the download. */
const tidy = (c: Candle): Candle => ({ t: c.t, o: +c.o.toPrecision(7), h: +c.h.toPrecision(7), l: +c.l.toPrecision(7), c: +c.c.toPrecision(7), v: Math.round(c.v) });

/** Merges fresh bars into stored ones: fresh bars replace anything from their first timestamp on. */
export function mergeBars(old: Candle[], fresh: Candle[], keepDays = 7): Candle[] {
  if (!fresh.length) return old;
  const first = fresh[0].t;
  const merged = [...old.filter(c => c.t < first), ...fresh];
  const cutoff = fresh[fresh.length - 1].t - keepDays * 86_400_000;
  return merged.filter(c => c.t >= cutoff);
}

/** Splits bars into sessions by Shanghai date, oldest first. */
export function sessions(bars: Candle[]): Array<{ date: string; bars: Candle[] }> {
  const out: Array<{ date: string; bars: Candle[] }> = [];
  for (const c of bars) {
    const date = dateOf(c.t);
    const last = out[out.length - 1];
    if (last && last.date === date) last.bars.push(c);
    else out.push({ date, bars: [c] });
  }
  return out;
}

export interface AssembleOptions {
  now: number;
  benchmark: string;
  source: string;
  note?: string;
}

export function assembleCn(states: SymbolState[], opts: AssembleOptions): MarketData | null {
  // The session shown is the latest date the benchmark (or, failing that, anyone) has bars for.
  const bench = states.find(s => s.symbol === opts.benchmark && s.bars.length);
  const latestBar = bench?.bars[bench.bars.length - 1] ?? states.flatMap(s => s.bars.slice(-1)).sort((a, b) => b.t - a.t)[0];
  if (!latestBar) return null;
  const sessionDate = dateOf(latestBar.t);
  const session = cnSessionOf(sessionDate);
  const marketOpen = cnMarketOpen(opts.now, sessionDate);

  const assets: AssetSeries[] = [];
  let lastBarEnd = 0;
  for (const s of states) {
    const days = sessions(s.bars);
    const todayIdx = days.findIndex(d => d.date === sessionDate);
    if (todayIdx < 0) continue; // no trading in this session (halted, newly listed, or not loaded yet)
    const today = days[todayIdx];
    const prior = days.slice(0, todayIdx);
    if (!prior.length) continue; // need a previous close to measure the day from
    const prevSession = prior[prior.length - 1];
    // The last 5-minute bar of the previous session closes at 15:00: that is the official close.
    const prevClose = prevSession.bars[prevSession.bars.length - 1].c;

    const avgSlotVol = new Array<number>(SESSION_SLOTS).fill(0);
    const counts = new Array<number>(SESSION_SLOTS).fill(0);
    for (const day of prior.slice(-PRIOR_SESSIONS_FOR_VOLUME)) {
      const open = cnSessionOf(day.date).open;
      for (const c of day.bars) {
        const slot = cnSlot(c.t, open);
        if (slot < 0 || slot >= SESSION_SLOTS) continue;
        avgSlotVol[slot] += c.v;
        counts[slot]++;
      }
    }
    for (let i = 0; i < SESSION_SLOTS; i++) avgSlotVol[i] = counts[i] ? Math.round(avgSlotVol[i] / counts[i]) : 0;

    lastBarEnd = Math.max(lastBarEnd, today.bars[today.bars.length - 1].t + BAR);
    assets.push({
      symbol: s.symbol,
      name: s.name,
      sector: s.sector,
      group: s.group,
      candles: [...prevSession.bars, ...today.bars].map(tidy),
      prevClose,
      avgSlotVol,
      options: null,
      netInflow: s.netInflow ?? null,
    });
  }
  if (!assets.length) return null;
  return {
    market: 'cn',
    source: opts.source,
    note: opts.note,
    live: marketOpen,
    marketOpen,
    asOf: Math.min(lastBarEnd, session.close, Math.max(opts.now, session.open)),
    session,
    sessionDate,
    benchmark: opts.benchmark,
    assets,
  };
}
