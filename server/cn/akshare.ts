import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Candle } from '../../src/data/types';

const run = promisify(execFile);

/**
 * Runs the akshare bridge (scripts/cn_fetch.py). The bridge prints one JSON
 * document on stdout; anything on stderr or a non-zero exit becomes an error.
 * Python 3 + akshare must be installed where the server runs
 * (`pip install akshare`); override the interpreter with CN_FETCH_PYTHON.
 */
export const CN_FETCH_SCRIPT = new URL('../../scripts/cn_fetch.py', import.meta.url).pathname;

export async function runBridge(args: string[], timeoutMs = 120_000): Promise<unknown> {
  const python = process.env.CN_FETCH_PYTHON ?? 'python3';
  try {
    const { stdout, stderr } = await run(python, [CN_FETCH_SCRIPT, ...args], {
      timeout: timeoutMs,
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, PYTHONWARNINGS: 'ignore', TQDM_DISABLE: '1' },
    });
    try {
      return JSON.parse(stdout);
    } catch {
      throw new Error(`cn_fetch ${args[0]} returned bad JSON: ${String(stderr ?? '').trim().slice(0, 200) || stdout.slice(0, 200)}`);
    }
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
    const tail = String(err.stderr ?? err.message).trim().split('\n').at(-1) ?? err.message;
    throw new Error(`cn_fetch ${args[0]} failed: ${tail}`);
  }
}

export interface CnMember { code: string; name: string; exchange: string; }

export async function fetchConstituents(): Promise<{ asOf: string; members: CnMember[] }> {
  const d = (await runBridge(['constituents'])) as { asOf: string; members: CnMember[] };
  if (!Array.isArray(d.members) || d.members.length < 250) throw new Error(`only ${d.members?.length ?? 0} CSI 300 members`);
  return d;
}

export interface CnBars { symbol: string; bars: Candle[]; }

export async function fetchBars(code: string, start: string, end: string, etf = false): Promise<CnBars> {
  const args = etf ? ['bars', code, start, end, 'etf'] : ['bars', code, start, end];
  const d = (await runBridge(args, 60_000)) as CnBars;
  if (!Array.isArray(d.bars)) throw new Error(`no bars for ${code}`);
  return d;
}

export interface CnFundFlow { code: string; name: string; netInflow: number | null; }

export async function fetchFundFlow(): Promise<CnFundFlow[]> {
  const d = (await runBridge(['fundflow'], 240_000)) as { rows: CnFundFlow[] };
  if (!Array.isArray(d.rows) || !d.rows.length) throw new Error('empty fund-flow table');
  return d.rows;
}
