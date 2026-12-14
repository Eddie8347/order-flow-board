import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { MarketData } from '../../src/data/types';
import { CN_ETFS } from '../../src/data/sectors';
import { newStats, pool, type RequestStats } from '../http';
import { assembleCn, mergeBars, sessions, type SymbolState } from './assemble';
import { fetchBars, fetchFundFlow } from './akshare';
import { loadMembers, type Constituent } from './hs300';
import { nextCnOpenCheck, shDate } from '../../src/data/time';

/**
 * Keeps the A-share board fresh.
 *
 *  - On start: reads the CSI 300 list (live from the CSI site, bundled copy
 *    as fallback), shows the last saved session from disk straight away (if
 *    any), then loads about a week of 5-minute bars for every name via the
 *    akshare bridge (Eastmoney).
 *  - While the market is open: pulls today's bars for every name every few
 *    minutes.
 *  - While it is closed: one last round after the close, then a cheap check
 *    every 30 minutes for the next session, and always one at 09:36 Shanghai
 *    time on weekdays so a new session is picked up within minutes.
 *  - In the background: today's main-force net inflow for every name, about
 *    every 30 minutes (one table fetch for the whole market).
 */

export interface CnEngineOptions {
  /** Minutes between refresh rounds while the market is open. */
  refreshMinutes: number;
  /** Where to save the last session and the CSI 300 list. Null: no disk cache. */
  cacheFile: string | null;
  concurrency: number;
  /** Minutes between fund-flow table fetches. 0 turns fund flow off. */
  fundFlowMinutes: number;
  /** Load only the first N names (for quick tests). */
  limit?: number;
  log: (msg: string) => void;
}

export type Phase = 'starting' | 'loading' | 'ready' | 'error';

export interface CnStatus {
  phase: Phase;
  loaded: number;
  total: number;
  marketOpen: boolean;
  sessionDate: string | null;
  lastRefresh: number | null;
  nextRefresh: number | null;
  refreshMinutes: number;
  fundFlowLoaded: number;
  fromCache: boolean;
  members: number;
  membersSource: 'online' | 'bundled';
  lastError: string | null;
  stats: RequestStats;
}

const MIN = 60_000;
const CLOSED_CHECK_MIN = 30;
const RETRY_MIN = 5;
const BENCHMARK = '510300';

const todayStr = () => shDate(Date.now()).date;
const daysAgoStr = (n: number) => new Date(Date.parse(`${todayStr()}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const stamp = (date: string, hhmm: string) => `${date} ${hhmm}:00`;

export class CnEngine {
  private states = new Map<string, SymbolState>();
  private order: string[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private fundFlowTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private busy = false;
  private cached: { version: number; data: MarketData | null } = { version: -1, data: null };
  version = 0;
  readonly status: CnStatus;

  constructor(private readonly opts: CnEngineOptions) {
    this.status = {
      phase: 'starting', loaded: 0, total: 0, marketOpen: false, sessionDate: null, lastRefresh: null, nextRefresh: null,
      refreshMinutes: opts.refreshMinutes, fundFlowLoaded: 0, fromCache: false, members: 0, membersSource: 'bundled', lastError: null, stats: newStats(),
    };
  }

  /** The board's market file, rebuilt only when something changed. */
  marketData(now = Date.now()): MarketData | null {
    if (this.cached.version === this.version && this.cached.data) return this.cached.data;
    const data = assembleCn(this.order.map(s => this.states.get(s)!).filter(Boolean), {
      now,
      benchmark: BENCHMARK,
      source: 'CSI 300',
      note: 'akshare 5-min bars (Eastmoney) · fund flow (THS)',
    });
    if (data) {
      this.status.marketOpen = !!data.marketOpen;
      this.status.sessionDate = data.sessionDate ?? null;
    }
    this.cached = { version: this.version, data };
    return data;
  }

  async start(): Promise<void> {
    await this.init();
    void this.firstLoad();
  }

  /** Reads the CSI 300 list and the saved session, without fetching prices. */
  async init(): Promise<void> {
    const { members, source } = await loadMembers();
    this.status.membersSource = source;
    for (const [symbol, name] of CN_ETFS) this.add({ symbol, name, sector: 'etf' }, 'etf');
    for (const m of members) this.add(m, 'hs300');
    if (this.opts.limit) this.order = this.order.slice(0, this.opts.limit);
    this.status.total = this.order.length;
    this.status.members = members.length;

    await this.loadCache();
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.fundFlowTimer) clearTimeout(this.fundFlowTimer);
  }

  private add(c: Constituent, group: SymbolState['group']) {
    if (this.states.has(c.symbol)) return;
    this.states.set(c.symbol, { symbol: c.symbol, name: c.name, sector: c.sector, group, bars: [] });
    this.order.push(c.symbol);
  }

  private async firstLoad() {
    this.status.phase = this.status.fromCache ? 'ready' : 'loading';
    await this.refresh(7);
    if (this.stopped) return;
    this.status.phase = this.marketData() ? 'ready' : 'error';
    if (this.status.phase === 'error') this.status.lastError = this.status.lastError ?? 'no CN data could be loaded';
    void this.fundFlowLoop();
    this.schedule();
  }

  /** One pass over every name. 7 days on the first load (history for relative volume), 1 day after. */
  async refresh(days: 1 | 7, only?: string[]): Promise<RequestStats> {
    if (this.busy) return newStats();
    this.busy = true;
    const symbols = only ?? this.order;
    const stats = newStats();
    const started = Date.now();
    const end = stamp(todayStr(), '15:00');
    const start = days === 7 ? stamp(daysAgoStr(7), '09:30') : stamp(todayStr(), '09:30');
    let loaded = 0;
    let lastError: string | null = null;
    let failStreak = 0;
    let unreachable = false;
    const fetchOne = async (symbol: string) => {
      if (this.stopped || unreachable) return;
      const state = this.states.get(symbol)!;
      try {
        const b = await fetchBars(symbol, start, end, state.group === 'etf');
        if (b.bars.length) {
          state.bars = mergeBars(state.bars, b.bars);
          state.error = undefined;
        }
        failStreak = 0;
        stats.ok++;
      } catch (e) {
        state.error = e instanceof Error ? e.message : String(e);
        lastError = `${symbol}: ${state.error}`;
        stats.failed++;
        // Nothing answering at all: stop early instead of trying 300 names one by one.
        if (++failStreak >= 12 && stats.ok === 0) unreachable = true;
      }
      loaded++;
      if (!only) this.status.loaded = Math.max(this.status.loaded, loaded);
      if (loaded % 50 === 0) this.version++;
    };
    try {
      await pool(symbols, this.opts.concurrency, fetchOne);
      // Eastmoney drops individual requests under parallel load; one retry
      // pass over the names that came back with nothing usually picks them up.
      if (!unreachable && !this.stopped) {
        const retry = symbols.filter(s => {
          const st = this.states.get(s)!;
          return st.error && !st.bars.length;
        });
        if (retry.length) {
          this.opts.log(`CN: retrying ${retry.length} names that came back empty`);
          await pool(retry, this.opts.concurrency, fetchOne);
        }
      }
    } finally {
      this.busy = false;
    }
    this.version++;
    if (!unreachable) this.status.lastRefresh = Date.now();
    this.status.lastError = unreachable
      ? `akshare / Eastmoney is not answering from this network (${(lastError as string | null)?.split(': ').slice(1).join(': ') || 'no reply'}). Retrying every ${RETRY_MIN} minutes.`
      : lastError;
    for (const k of Object.keys(stats) as Array<keyof RequestStats>) this.status.stats[k] += stats[k];
    if (unreachable) this.opts.log(`CN: ${this.status.lastError}`);
    else this.opts.log(`CN ${days}d round: ${symbols.length} names in ${((Date.now() - started) / 1000).toFixed(0)}s · ${stats.ok} ok · ${stats.failed} failed`);
    this.marketData();
    void this.saveCache();
    return stats;
  }

  private schedule() {
    if (this.stopped) return;
    const now = Date.now();
    const data = this.marketData(now);
    let wait: number;
    let next: () => Promise<void>;
    if (!data) {
      // Nothing loaded yet (offline, or the source refused): try the full load again soon.
      wait = RETRY_MIN * MIN;
      next = async () => {
        this.status.phase = this.status.phase === 'error' ? 'error' : 'loading';
        await this.refresh(7);
        if (this.marketData()) { this.status.phase = 'ready'; this.status.lastError = null; }
      };
    } else if (data.marketOpen) {
      wait = this.status.refreshMinutes * MIN;
      next = async () => { await this.refresh(1); };
    } else if (data.session && now >= data.session.close && now < data.session.close + 25 * MIN) {
      wait = Math.max(MIN, data.session.close + 20 * MIN - now); // one last round once the closing bars settle
      next = async () => { await this.refresh(1); };
    } else {
      // Check every 30 minutes, but never sleep through the next open.
      wait = Math.max(MIN, Math.min(CLOSED_CHECK_MIN * MIN, nextCnOpenCheck(now) - now));
      next = async () => {
        // Cheap check: has a new session started for the benchmark?
        const before = this.status.sessionDate;
        await this.refresh(1, [BENCHMARK]);
        if (this.marketData()?.sessionDate !== before) await this.refresh(7);
      };
    }
    this.status.nextRefresh = now + wait;
    this.timer = setTimeout(async () => {
      try { await next(); } catch (e) { this.status.lastError = String(e); }
      this.schedule();
    }, wait);
  }

  private async fundFlowLoop() {
    if (this.stopped || this.opts.fundFlowMinutes <= 0) return;
    await this.refreshFundFlow();
    if (this.stopped) return;
    this.fundFlowTimer = setTimeout(() => void this.fundFlowLoop(), this.opts.fundFlowMinutes * MIN);
  }

  /** One table fetch covers the whole market; only CSI 300 members are kept. */
  async refreshFundFlow(): Promise<void> {
    try {
      const rows = await fetchFundFlow();
      const byCode = new Map(rows.map(r => [r.code, r.netInflow]));
      let n = 0;
      for (const s of this.states.values()) {
        const v = byCode.get(s.symbol);
        if (v != null) { s.netInflow = v; n++; }
      }
      this.status.fundFlowLoaded = n;
      this.version++;
      this.opts.log(`CN fund flow: ${n} names`);
      void this.saveCache(); // keep net inflow in the saved session, or a restart loses it until the next fetch
    } catch (e) {
      this.opts.log(`CN fund flow: ${e instanceof Error ? e.message : e}`);
    }
  }

  /** Everything collected so far, for tests and tools. */
  snapshot(): SymbolState[] {
    return this.order.map(s => this.states.get(s)!);
  }

  private async loadCache() {
    if (!this.opts.cacheFile) return;
    try {
      const saved = JSON.parse(await readFile(this.opts.cacheFile, 'utf8')) as { savedAt: number; states: SymbolState[] };
      if (Date.now() - saved.savedAt > 7 * 86_400_000) return;
      let n = 0;
      for (const s of saved.states) {
        const state = this.states.get(s.symbol);
        if (!state) continue;
        state.bars = s.bars;
        state.netInflow = s.netInflow;
        n++;
      }
      if (n) {
        this.version++;
        this.status.fromCache = !!this.marketData();
        this.opts.log(`CN: showing the saved session (${n} names) while fresh data loads`);
      }
    } catch {
      /* no cache yet */
    }
  }

  private async saveCache() {
    if (!this.opts.cacheFile) return;
    try {
      await mkdir(dirname(this.opts.cacheFile), { recursive: true });
      const states = [...this.states.values()].filter(s => s.bars.length);
      await writeFile(this.opts.cacheFile, JSON.stringify({ savedAt: Date.now(), states }));
    } catch (e) {
      this.opts.log(`CN: could not save the cache (${e instanceof Error ? e.message : e})`);
    }
  }
}

/** Today's traded value, to rank names by activity. */
export function dollarVolume(s: { bars: Array<{ c: number; v: number; t: number }> }): number {
  const last = sessions(s.bars as never).at(-1);
  return last ? last.bars.reduce((sum, c) => sum + c.c * c.v, 0) : 0;
}
