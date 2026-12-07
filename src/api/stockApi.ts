// Stock API Service for DarvishSignal
// 驗證方式見 frontend-api-auth-integration.md：每個 /api/* request 帶
// Authorization: Bearer <token>，token 即 AccountService 登入回傳的 JWT。
import { useAuthStore } from '../stores/authStore'

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? 'https://api.darvishkzone.com'

export const CHART_HISTORY_LIMIT = 500

// --- Types ---

export interface Stock {
  symbol: string
  name: string
  enabled: boolean
  issued_shares: number
}

export interface DailyDataItem {
  trade_date: string
  open: number
  high: number
  low: number
  close: number
  volume: number
  turnover_rate?: number
  foreign_net?: number
  trust_net?: number
  dealer_net?: number
  institutional_investors_net?: number
  margin_balance?: number
  short_balance?: number
  short_margin_ratio?: number
  // 融資維持率，比率（1.6805 = 168.05%）；個股整體數值，無融資餘額或資料缺漏日為 null。
  // 後端未部署新版的環境沒有這個 key（undefined）→ 讀取時 ?? null。見 frontend-daily-margin-maint-ratio-integration.md
  margin_maint_ratio?: number | null
  vol_ma5?: number
  vol_ma10?: number
  vol_ma20?: number
  foreign_net_5d_avg?: number
  foreign_net_10d_avg?: number
  foreign_net_15d_avg?: number
  foreign_net_20d_avg?: number
  foreign_net_30d_avg?: number
  trust_net_5d_avg?: number
  trust_net_10d_avg?: number
  trust_net_15d_avg?: number
  trust_net_20d_avg?: number
  trust_net_30d_avg?: number
  // 價格均線（收盤價 5/10/20 日）與 KD(9,3,3)：後端算好，前端不再自算。
  // 當天盤中那筆尚未計算時為 null
  ma5?: number | null
  ma10?: number | null
  ma20?: number | null
  kd_k?: number | null
  kd_d?: number | null
  rsi_9?: number
  rsi_14?: number
  macd?: number
  macd_signal?: number
  macd_hist?: number
  bb_upper?: number
  bb_middle?: number
  bb_lower?: number
  bb_percent_b?: number
  bb_bandwidth?: number
  foreign_holding_pct?: number
  insti_holding_pct?: number
  price_limit_up?: boolean
  price_limit_down?: boolean
}

export type PickType = 'breakout' | 're_entry' | 'dip'

export interface AlphaPickItem {
  symbol: string
  trade_date: string
  pick_type?: PickType
  name: string
  close: number
  volume: number
  vol_ma5?: number
  vol_ma10?: number
  vol_ma20?: number
  rsi_14: number
  macd: number
  macd_signal: number
  macd_hist: number
  bb_upper?: number
  bb_bandwidth?: number
  bb_percent_b: number
  insti_net_5d_sum: number
  insti_net_5d_avg: number
  insti_net_10d_sum: number
  insti_net_10d_avg: number
  insti_net_15d_sum: number
  insti_net_15d_avg: number
  insti_net_30d_sum: number
  insti_net_30d_avg: number
  cond_insti: boolean
  cond_insti_bullish: boolean
  cond_rsi: boolean
  cond_macd: boolean
  cond_vol_ma10: boolean
  cond_vol_ma20: boolean
  cond_bb_narrow: boolean
  cond_bb_near_upper: boolean
  cond_turnover_surge: boolean
  reasons: string
}

export interface AlphaPickResponse {
  trade_date: string
  count: number
  picks: AlphaPickItem[]
}

export interface AlphaPickSummaryItem {
  symbol: string
  name: string
  pick_count: number
  first_date: string
  last_date: string
}

export interface SellAlertItem {
  symbol: string
  trade_date: string
  name: string
  close: number
  volume: number
  vol_ma10?: number
  rsi_14: number
  macd_hist: number
  bb_percent_b: number
  foreign_net_5d_sum?: number
  foreign_net_5d_avg?: number
  foreign_net_10d_sum?: number
  foreign_net_10d_avg?: number
  foreign_net_15d_sum?: number
  foreign_net_15d_avg?: number
  foreign_net_30d_sum?: number
  foreign_net_30d_avg?: number
  trust_net_5d_sum?: number
  trust_net_5d_avg?: number
  trust_net_10d_sum?: number
  trust_net_10d_avg?: number
  trust_net_15d_sum?: number
  trust_net_15d_avg?: number
  trust_net_30d_sum?: number
  trust_net_30d_avg?: number
  conditions_met: number
  cond_foreign_sell?: boolean
  cond_foreign_accel?: boolean
  cond_trust_sell?: boolean
  cond_trust_accel?: boolean
  cond_high_black?: boolean
  cond_price_up_vol_down?: boolean
  cond_rsi_overbought?: boolean
  cond_rsi_divergence?: boolean
  cond_macd_turn_neg?: boolean
  cond_macd_divergence?: boolean
  cond_bb_below?: boolean
  cond_macd_death_cross?: boolean
  cond_margin_surge?: boolean
  cond_turnover_surge?: boolean
  cond_vol_surge_flat?: boolean
  reasons: string
}

export interface SellAlertResponse {
  trade_date: string
  count: number
  sells: SellAlertItem[]
}

export interface StockSignalResponse<T> {
  symbol: string
  count: number
  records: T[]
}

// --- API Functions ---

// --- Trade Records Types ---

export interface MarketData {
  trade_date: string
  taiex_open: number
  taiex_high: number
  taiex_low: number
  taiex_close: number
  total_volume: number
  foreign_net: number
  margin_balance: number
  margin_balance_change: number
  // 以下見 frontend-market-integration.md：後端未部署新版的環境不會有這些 key（undefined），
  // 讀取時一律加預設值（數值 ?? null、訊號 ?? false）。數值缺漏日是 null，不可當 0。
  txf_foreign_oi_net?: number | null // 台指期外資未平倉淨口數（負 = 淨空單）
  txf_total_oi_net?: number | null // 台指期三大法人合計未平倉淨口數
  tw_vix_close?: number | null // 台指 VIX 收盤
  day_trade_sell_amount_pct?: number | null // 當沖賣出金額佔比，比率（0.2804 = 28.04%）
  sig_bottom?: boolean // 大盤底部訊號 → K 線買箭頭
  sig_top?: boolean // 大盤頭部訊號 → K 線賣箭頭（可能與 sig_bottom 同日為 true）
  // 加權指數均線（點）與 KD：後端用完整歷史算好，直接用、不要用回傳的資料重算（limit 不夠長算不出 ma240）。
  // 資料天數不足或當日指標尚未算出時為 null。
  kd_k?: number | null
  kd_d?: number | null
  ma5?: number | null
  ma10?: number | null
  ma20?: number | null
  ma60?: number | null
  ma120?: number | null
  ma240?: number | null
}

export interface TradeRecord {
  name: string
  performance: number | null
  price: number
  symbol: string
  trade_date: string
  type: 'BUY' | 'SELL'
}

export interface TradeRecordsResponse {
  avg_performance: number
  count: number
  loss_count: number
  profit_count: number
  records: TradeRecord[]
  win_rate: number
}

// --- 大戶 / 散戶持股 (週頻，集保戶股權分散) ---
export interface PeriodHoldingItem {
  symbol: string
  name: string
  trade_date: string
  major_ratio: number | null
  retail_ratio: number | null
}

// --- 我的最愛群組（/api/favorites，見 frontend-favorites-integration.md） ---
export interface FavoriteItem {
  symbol: string
  name: string
  created_time: string // RFC 3339，用 new Date() 解析
}

export interface FavoriteGroup {
  group_no: number // 從 1 開始；POST / DELETE 用這個值
  name: string // 使用者自訂名稱，或預設的「群組一」……；是使用者輸入，一律當純文字顯示（{{ }} 已轉義）
  count: number
  items: FavoriteItem[] // 依加入時間新到舊；空群組是 []
}

export interface FavoriteGroups {
  max_groups: number
  max_stocks_per_group: number
  groups: FavoriteGroup[] // 固定 max_groups 個，依 group_no 由小到大
}

export interface FavoriteGroupItem extends FavoriteItem {
  group_no: number
}

// PUT /api/favorites/groups/:no 的回應：name 是後端去掉前後空白後實際存下的名稱
export interface FavoriteGroupName {
  group_no: number
  name: string
}

// --- 自訂訊號（/api/custom-signals，見 frontend-custom-signal-integration.md） ---
export type CustomSignalSide = 'long' | 'short'
export type CustomSignalOp = 'gt' | 'lt'
export type CustomSignalKind =
  | 'vol_ma'
  | 'insti_avg'
  | 'margin_balance'
  | 'short_balance'
  | 'short_margin_ratio'
  | 'rsi'
  | 'macd_hist'
  | 'bb_percent_b'
  | 'kd_k'
  | 'kd_cross'
  | 'price_ma'

// 後端只保留這些欄位；各 kind 必填欄位見文件 §2.2
export interface CustomSignalCondition {
  id: string // 前端產生，1–64 字元，同一陣列內唯一
  side: CustomSignalSide
  kind: CustomSignalKind
  op?: CustomSignalOp
  value?: number
  period?: number
  entity?: 'foreign' | 'trust'
  cross?: 'golden' | 'death'
}

// GET /api/custom-signals 的 items[]；GET/PUT 單檔回應沒有 name / created_time
export interface CustomSignalItem {
  symbol: string
  name?: string
  enabled: boolean // 使用者自己的開關
  active: boolean // 是否在會員上限內（false = 超過上限，未生效，不畫標記）
  conditions: CustomSignalCondition[]
  created_time?: string
  updated_time: string | null
}

export interface CustomSignalList {
  max_stocks: number
  max_conditions_per_side: number
  items: CustomSignalItem[] // 依 created_time 由舊到新；沒有設定時是 []
}

export interface CustomSignalPayload {
  enabled: boolean
  conditions: CustomSignalCondition[] // 整份覆寫
}

// 401 專用錯誤：呼叫端可用 instanceof 區分「需要重新登入」與一般失敗。
// reason 對應後端 body：'token expired'（過期）| 'unauthorized'（沒帶 / 無效）。
export class AuthError extends Error {
  reason: 'token expired' | 'unauthorized'
  constructor(reason: 'token expired' | 'unauthorized') {
    super(reason)
    this.name = 'AuthError'
    this.reason = reason
  }
}

// 其他非 2xx：status 為 HTTP 狀態碼，body 為解析後的 JSON（可能是 null）。
// 例：加入我的最愛回 409 時，body.limit 是目前上限。
export class ApiError extends Error {
  status: number
  body: { error?: string; detail?: string; limit?: number } | null
  constructor(status: number, body: ApiError['body']) {
    super(body?.error ?? body?.detail ?? `TWStockAPI ${status}`)
    this.name = 'ApiError'
    this.status = status
    this.body = body
  }
}

async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const auth = useAuthStore()
  const headers = new Headers(options.headers)
  // 沒 token 時不送 header，避免送出 "Bearer null"（後端一律回 401 unauthorized）
  if (auth.token) headers.set('Authorization', `Bearer ${auth.token}`)
  if (options.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const res = await fetch(url, { ...options, headers })

  // 204 沒有 body（DELETE 成功），不能呼叫 res.json()
  if (res.status === 204) return null as T
  const body = await res.json().catch(() => null)

  if (res.status === 401) {
    const reason = body?.error === 'token expired' ? 'token expired' : 'unauthorized'
    auth.handleUnauthorized(reason)
    throw new AuthError(reason)
  }
  if (!res.ok) throw new ApiError(res.status, body)
  return body as T
}

export const stockApi = {
  // Stocks
  async getStockList(enabledOnly = true): Promise<Stock[]> {
    const url = enabledOnly
      ? `${API_BASE_URL}/api/stocks?enabled=true`
      : `${API_BASE_URL}/api/stocks`
    return apiFetch<Stock[]>(url)
  },

  async getStockBySymbol(symbol: string): Promise<Stock> {
    return apiFetch<Stock>(`${API_BASE_URL}/api/stocks/${symbol}`)
  },

  // Daily Data
  async getMarketDates(limit = 60): Promise<string[]> {
    return apiFetch<string[]>(`${API_BASE_URL}/api/daily/dates?limit=${limit}`)
  },

  async getDailyDataByDate(date: string): Promise<DailyDataItem[]> {
    return apiFetch<DailyDataItem[]>(`${API_BASE_URL}/api/daily/${date}`)
  },

  async getStockHistory(symbol: string, limit = CHART_HISTORY_LIMIT): Promise<DailyDataItem[]> {
    return apiFetch<DailyDataItem[]>(`${API_BASE_URL}/api/daily/stock/${symbol}?limit=${limit}`)
  },

  // Alpha Pick - BUY signals
  async getAlphaPickLatest(): Promise<AlphaPickResponse> {
    return apiFetch<AlphaPickResponse>(`${API_BASE_URL}/api/alpha/pick/latest`)
  },

  async getAlphaPickByDate(date: string): Promise<AlphaPickResponse> {
    return apiFetch<AlphaPickResponse>(`${API_BASE_URL}/api/alpha/pick/${date}`)
  },

  async getAlphaPickDates(limit = 30): Promise<string[]> {
    return apiFetch<string[]>(`${API_BASE_URL}/api/alpha/pick/dates?limit=${limit}`)
  },

  async getAlphaPickSummary(): Promise<AlphaPickSummaryItem[]> {
    return apiFetch<AlphaPickSummaryItem[]>(`${API_BASE_URL}/api/alpha/pick/summary`)
  },

  async getAlphaPickByStock(symbol: string): Promise<StockSignalResponse<AlphaPickItem>> {
    return apiFetch<StockSignalResponse<AlphaPickItem>>(`${API_BASE_URL}/api/alpha/pick/stock/${symbol}`)
  },

  // Sell Alerts - SELL signals
  async getSellLatest(): Promise<SellAlertResponse> {
    return apiFetch<SellAlertResponse>(`${API_BASE_URL}/api/alpha/sell/latest`)
  },

  async getSellByDate(date: string): Promise<SellAlertResponse> {
    return apiFetch<SellAlertResponse>(`${API_BASE_URL}/api/alpha/sell/${date}`)
  },

  async getSellSummary(): Promise<AlphaPickSummaryItem[]> {
    return apiFetch<AlphaPickSummaryItem[]>(`${API_BASE_URL}/api/alpha/sell/summary`)
  },

  async getSellByStock(symbol: string): Promise<StockSignalResponse<SellAlertItem>> {
    return apiFetch<StockSignalResponse<SellAlertItem>>(`${API_BASE_URL}/api/alpha/sell/stock/${symbol}`)
  },

  // Trade Records - robot performance
  async getTradeRecords(from: string, to: string): Promise<TradeRecordsResponse> {
    return apiFetch<TradeRecordsResponse>(`${API_BASE_URL}/api/trade/trade-records?from=${from}&to=${to}`)
  },

  // Market - TAIEX 大盤資料
  async getMarket(limit = 60): Promise<MarketData[]> {
    return apiFetch<MarketData[]>(`${API_BASE_URL}/api/market?limit=${limit}`)
  },

  // 大戶 / 散戶持股 (週頻)
  async getPeriodHolding(symbol: string): Promise<PeriodHoldingItem[]> {
    return apiFetch<PeriodHoldingItem[]>(`${API_BASE_URL}/api/period/holding/${symbol}`)
  },

  // 我的最愛群組（一律需要登入；群組數與每組上限依 member_level，以 GET 回傳值為準）
  async getFavorites(): Promise<FavoriteGroups> {
    return apiFetch<FavoriteGroups>(`${API_BASE_URL}/api/favorites`)
  },

  // 201（新加入）與 200（該群組本來就有）都回傳該筆。
  // 404 body.error：'group not found'（群組資訊過期，重新 GET）| 'stock not found'；
  // 409 群組已滿（ApiError.body.limit 為每組上限）
  async addFavorite(groupNo: number, symbol: string): Promise<FavoriteGroupItem> {
    return apiFetch<FavoriteGroupItem>(`${API_BASE_URL}/api/favorites/groups/${groupNo}`, {
      method: 'POST',
      body: JSON.stringify({ symbol })
    })
  },

  // 204；本來就不在該群組也回 204。只移除這個群組的那一筆，其他群組的同一檔不受影響
  async removeFavorite(groupNo: number, symbol: string): Promise<void> {
    await apiFetch<null>(
      `${API_BASE_URL}/api/favorites/groups/${groupNo}/${encodeURIComponent(symbol)}`,
      { method: 'DELETE' }
    )
  },

  // 自訂訊號（一律需要登入；max_stocks / max_conditions_per_side 以 GET 回傳值為準）
  async getCustomSignals(): Promise<CustomSignalList> {
    return apiFetch<CustomSignalList>(`${API_BASE_URL}/api/custom-signals`)
  },

  // 200 回後端正規化後的設定（conditions 以它為準）。
  // 400 body.error：'invalid request' | 'invalid conditions[i].field' | 'enabled requires conditions' | 'too many conditions'
  // 404 { error: 'stock not found' }；409 { error: 'custom signal limit reached', limit }（新增第 N+1 檔）
  async putCustomSignal(symbol: string, payload: CustomSignalPayload): Promise<CustomSignalItem> {
    return apiFetch<CustomSignalItem>(`${API_BASE_URL}/api/custom-signals/${encodeURIComponent(symbol)}`, {
      method: 'PUT',
      body: JSON.stringify(payload)
    })
  },

  // 204；本來就沒有設定、股票不存在也回 204
  async deleteCustomSignal(symbol: string): Promise<void> {
    await apiFetch<null>(`${API_BASE_URL}/api/custom-signals/${encodeURIComponent(symbol)}`, {
      method: 'DELETE'
    })
  },

  // 群組改名（文件 §3.4）：名稱請先用 favoritesStore.normalizeGroupName 檢查。
  // 200 { group_no, name }；400 名稱不合法；404 { error: 'group not found' }（群組資訊過期，重新 GET）
  async renameFavoriteGroup(groupNo: number, name: string): Promise<FavoriteGroupName> {
    return apiFetch<FavoriteGroupName>(`${API_BASE_URL}/api/favorites/groups/${groupNo}`, {
      method: 'PUT',
      body: JSON.stringify({ name })
    })
  },
}

export default stockApi
