import { describe, expect, it } from 'vitest';
import { assembleCn, mergeBars, type SymbolState } from './assemble';
import { cnSlot, shTime } from '../../src/data/time';
import type { Candle } from '../../src/data/types';

const BAR = 300_000;

/** Builds a stock's bars for a list of Shanghai dates: 24 morning + 24 afternoon bars. */
function bars(dates: string[], price: (day: number, slot: number) => number, vol = 100, slots = 48): Candle[] {
  const out: Candle[] = [];
  dates.forEach((date, d) => {
    const open = shTime(date, 9, 30);
    for (let i = 0; i < slots; i++) {
      const t = open + (i < 24 ? i : i + 18) * BAR; // lunch 11:30–13:00 is 18 slots
      const c = price(d, i);
      out.push({ t, o: c, h: c, l: c, c, v: vol * (d + 1) });
    }
  });
  return out;
}

describe('CN session slots', () => {
  it('compresses the lunch break out: morning 0-23, afternoon 24-47', () => {
    const open = shTime('2026-11-27', 9, 30);
    expect(cnSlot(open, open)).toBe(0);
    expect(cnSlot(open + 23 * BAR, open)).toBe(23);
    expect(cnSlot(open + 24 * BAR, open)).toBe(-1); // 11:30, lunch
    expect(cnSlot(open + 41 * BAR, open)).toBe(-1); // 12:55, lunch
    expect(cnSlot(open + 42 * BAR, open)).toBe(24); // 13:00
    expect(cnSlot(open + 53 * BAR, open)).toBe(35); // 13:55
    expect(cnSlot(open + 65 * BAR, open)).toBe(47); // 14:55
    expect(cnSlot(open + 66 * BAR, open)).toBe(-1); // 15:00, closed
    expect(cnSlot(open - BAR, open)).toBe(-1);
  });
});

describe('CN session assembly', () => {
  const dates = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27'];
  const etf: SymbolState = { symbol: '510300', name: '沪深300ETF', sector: 'etf', group: 'etf', bars: bars(dates, (d, i) => 4 + d * 0.01 + i * 0.0001) };

  it('shows the latest session, measured from the previous close', () => {
    const today = bars(['2026-11-27'], (_, i) => 10 + i * 0.01, 100, 30);
    const bank: SymbolState = { symbol: '000001', name: '平安银行', sector: 'bank', group: 'hs300', bars: [...bars(dates.slice(0, 4), () => 9.5), ...today], netInflow: 123456789 };
    const halted: SymbolState = { symbol: '000002', name: '万科A', sector: 'realestate', group: 'hs300', bars: bars(dates.slice(0, 4), () => 6) };
    const now = shTime('2026-11-27', 14, 0);
    const data = assembleCn([etf, bank, halted], { now, benchmark: '510300', source: 'test' })!;
    expect(data.market).toBe('cn');
    expect(data.sessionDate).toBe('2026-11-27');
    expect(data.marketOpen).toBe(true);
    expect(data.session).toEqual({ open: shTime('2026-11-27', 9, 30), close: shTime('2026-11-27', 15, 0) });
    expect(data.assets.map(a => a.symbol)).toEqual(['510300', '000001']); // 000002 has no bars today
    const b = data.assets[1];
    expect(b.prevClose).toBe(9.5); // last bar of Thursday: the official close
    expect(b.candles.length).toBe(48 + 30); // previous session + today
    expect(b.avgSlotVol).toHaveLength(48);
    expect(b.avgSlotVol![0]).toBe(250); // mean of 100, 200, 300, 400
    expect(b.options).toBeNull(); // no option walls on the A-share board
    expect(b.netInflow).toBe(123456789);
  });

  it('is closed during the lunch break', () => {
    const data = assembleCn([etf], { now: shTime('2026-11-27', 12, 0), benchmark: '510300', source: 'test' })!;
    expect(data.marketOpen).toBe(false);
  });

  it('reads a closed market as the last session', () => {
    const data = assembleCn([etf], { now: shTime('2026-11-27', 20, 0), benchmark: '510300', source: 'test' })!;
    expect(data.marketOpen).toBe(false);
    expect(data.asOf).toBe(shTime('2026-11-27', 15, 0));
  });

  it('merges fresh bars over stored ones', () => {
    const old = [{ t: 0, o: 1, h: 1, l: 1, c: 1, v: 1 }, { t: BAR, o: 1, h: 1, l: 1, c: 1, v: 1 }];
    const merged = mergeBars(old, [{ t: BAR, o: 2, h: 2, l: 2, c: 2, v: 2 }, { t: 2 * BAR, o: 3, h: 3, l: 3, c: 3, v: 3 }]);
    expect(merged.map(c => c.c)).toEqual([1, 2, 3]);
  });
});
