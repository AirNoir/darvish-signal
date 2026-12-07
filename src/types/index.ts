// Stock data interface - compatible with future backend
export interface StockData {
  time: string;    // Format: YYYY-MM-DD
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  price_limit_up?: boolean;   // 當日漲停
  price_limit_down?: boolean; // 當日跌停
}

// 價格均線（收盤價 5/10/20 日；大盤另有 60/120/240 日）
export interface PriceMAData {
  time: string;
  ma5: number | null;
  ma10: number | null;
  ma20: number | null;
  ma60?: number | null;
  ma120?: number | null;
  ma240?: number | null;
}

export interface KDData {
  time: string;
  k: number;
  d: number;
}

export interface RSIData {
  time: string;
  rsi9: number | null;
  rsi14: number | null;
}

export interface MACDData {
  time: string;
  macd: number | null;
  signal: number | null;
  histogram: number | null;
}

export interface BollingerData {
  time: string;
  upper: number | null;
  middle: number | null;
  lower: number | null;
  percentB: number | null;
}

export interface InstitutionalData {
  time: string;
  foreign: number;
  trust: number;
  dealer: number;
}

// Additional chart data types
export interface TurnoverRateData {
  time: string;
  value: number | null;
}

export interface VolumeMAData {
  time: string;
  ma5: number | null;
  ma10: number | null;
  ma20: number | null;
}

export interface ForeignNetMAData {
  time: string;
  avg5: number | null;
  avg10: number | null;
  avg15: number | null;
  avg30: number | null;
}

export interface MarginData {
  time: string;
  balance: number | null;
  change: number | null;
}

export interface ShortData {
  time: string;
  balance: number | null;
  change: number | null;
}

export interface ShortMarginRatioData {
  time: string;
  value: number | null;
}

export interface HoldingPctData {
  time: string;
  value: number | null;
}

// 大戶 / 散戶持股 (%) — 週資料 forward-fill 對齊到日 K 線
export interface MajorRetailHoldingData {
  time: string;
  major: number | null;
  retail: number | null;
}

// 大盤專屬：台指期未平倉淨口數（外資 / 三大法人合計）
export interface FuturesOiData {
  time: string;
  foreign: number | null;
  total: number | null;
}

// Indicator settings for visibility control
export interface IndicatorSettings {
  // 價量指標
  volume: boolean;
  turnoverRate: boolean;
  volumeMA: boolean;
  // 法人買賣
  foreignNet: boolean;
  foreignNetMA: boolean;
  trustNet: boolean;
  foreignHoldingPct: boolean;
  instiHoldingPct: boolean;
  majorRetailHolding: boolean;
  // 融資融券
  marginBalance: boolean;
  marginChange: boolean;
  shortBalance: boolean;
  shortChange: boolean;
  shortMarginRatio: boolean;
  marginMaintRatio: boolean;
  // 技術指標
  rsi: boolean;
  macd: boolean;
  bollinger: boolean;
  kd: boolean;
  // 大盤專屬（個股無資料）
  futuresOi: boolean;
  twVix: boolean;
  dayTradePct: boolean;
}

// FinMind API response
export interface FinMindResponse {
  msg: string;
  status: number;
  data: FinMindStockData[];
}

export interface FinMindStockData {
  date: string;
  stock_id: string;
  Trading_Volume: number;
  Trading_money: number;
  open: number;
  max: number;
  min: number;
  close: number;
  spread: number;
  Trading_turnover: number;
}

// Chart data types for lightweight-charts
export interface CandlestickData {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface LineData {
  time: string;
  value: number;
}

export interface VolumeData {
  time: string;
  value: number;
  color: string;
}
