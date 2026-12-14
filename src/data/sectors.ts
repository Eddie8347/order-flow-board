/**
 * US sectors: the 11 GICS sectors the S&P 500 is split into, plus two groups
 * of our own for the index ETFs and for popular names outside the index.
 */
export interface UsSector {
  id: string;
  label: string;
  gics?: string;
}

export const US_SECTORS: UsSector[] = [
  { id: 'tech', label: 'Technology', gics: 'Information Technology' },
  { id: 'comm', label: 'Communication', gics: 'Communication Services' },
  { id: 'discretionary', label: 'Discretionary', gics: 'Consumer Discretionary' },
  { id: 'staples', label: 'Staples', gics: 'Consumer Staples' },
  { id: 'financials', label: 'Financials', gics: 'Financials' },
  { id: 'health', label: 'Health Care', gics: 'Health Care' },
  { id: 'industrials', label: 'Industrials', gics: 'Industrials' },
  { id: 'energy', label: 'Energy', gics: 'Energy' },
  { id: 'materials', label: 'Materials', gics: 'Materials' },
  { id: 'utilities', label: 'Utilities', gics: 'Utilities' },
  { id: 'realestate', label: 'Real Estate', gics: 'Real Estate' },
  { id: 'etf', label: 'Index ETFs' },
  { id: 'popular', label: 'Popular (non-S&P)' },
];

export const sectorIdFromGics = (gics: string): string | null =>
  US_SECTORS.find(s => s.gics?.toLowerCase() === gics.trim().toLowerCase())?.id ?? null;

/** The index ETFs on the US board. SPY is the benchmark every name is compared with. */
export const US_ETFS: Array<[symbol: string, name: string]> = [
  ['SPY', 'S&P 500 ETF'],
  ['QQQ', 'Nasdaq 100 ETF'],
  ['DIA', 'Dow Jones ETF'],
  ['IWM', 'Russell 2000 ETF'],
];

/**
 * A-share sectors: the 31 Shenwan (申万) level-1 industries (2021 edition),
 * plus the index ETFs. Ids are short English slugs; labels stay Chinese.
 * Which stock belongs to which sector lives in src/data/hs300.json.
 */
export interface CnSector {
  id: string;
  label: string;
}

export const CN_SECTORS: CnSector[] = [
  { id: 'agriculture', label: '农林牧渔' },
  { id: 'chemicals', label: '基础化工' },
  { id: 'steel', label: '钢铁' },
  { id: 'nonferrous', label: '有色金属' },
  { id: 'electronics', label: '电子' },
  { id: 'autos', label: '汽车' },
  { id: 'appliances', label: '家用电器' },
  { id: 'food', label: '食品饮料' },
  { id: 'textiles', label: '纺织服饰' },
  { id: 'lightmfg', label: '轻工制造' },
  { id: 'pharma', label: '医药生物' },
  { id: 'utilities', label: '公用事业' },
  { id: 'transport', label: '交通运输' },
  { id: 'realestate', label: '房地产' },
  { id: 'retail', label: '商贸零售' },
  { id: 'services', label: '社会服务' },
  { id: 'bank', label: '银行' },
  { id: 'nonbank', label: '非银金融' },
  { id: 'conglomerates', label: '综合' },
  { id: 'buildingmats', label: '建筑材料' },
  { id: 'construction', label: '建筑装饰' },
  { id: 'powerequip', label: '电力设备' },
  { id: 'machinery', label: '机械设备' },
  { id: 'defense', label: '国防军工' },
  { id: 'computer', label: '计算机' },
  { id: 'media', label: '传媒' },
  { id: 'telecom', label: '通信' },
  { id: 'coal', label: '煤炭' },
  { id: 'petrochem', label: '石油石化' },
  { id: 'environmental', label: '环保' },
  { id: 'beauty', label: '美容护理' },
  { id: 'etf', label: '指数ETF' },
];

/** The index ETFs on the A-share board. 510300 is the benchmark every name is compared with. */
export const CN_ETFS: Array<[symbol: string, name: string]> = [
  ['510300', '沪深300ETF'],
  ['510500', '中证500ETF'],
  ['159915', '创业板ETF'],
];

/**
 * Popular names traders follow that are not in the S&P 500. They sit in their
 * own "Popular" group and appear under the "All" universe. Edit freely, or set
 * your own list in flow.config.json. A name that joins the index moves to its
 * S&P 500 sector automatically.
 */
export const US_POPULAR: Array<[symbol: string, name: string]> = [
  ['MSTR', 'Strategy'],
  ['TSM', 'TSMC'],
  ['ARM', 'Arm Holdings'],
  ['ASML', 'ASML'],
  ['SHOP', 'Shopify'],
  ['SOFI', 'SoFi'],
  ['HIMS', 'Hims & Hers'],
  ['RKLB', 'Rocket Lab'],
  ['IONQ', 'IonQ'],
  ['CRWV', 'CoreWeave'],
  ['IREN', 'IREN'],
  ['MARA', 'MARA Holdings'],
  ['RIOT', 'Riot Platforms'],
  ['IBIT', 'iShares Bitcoin ETF'],
];
