import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import { useStockStore, type SignalMarker } from './stockStore';
import { useAuthStore } from './authStore';
import {
  stockApi,
  ApiError,
  AuthError,
  type DailyDataItem,
  type CustomSignalItem,
  type CustomSignalCondition,
  type CustomSignalKind,
  type CustomSignalSide,
  type CustomSignalOp
} from '../api/stockApi';
import { trackEvent } from '../lib/analytics';

// 自訂訊號（frontend-custom-signal-integration.md）：每位使用者、每檔股票一份多方 / 空方條件，
// 存在後端 /api/custom-signals（不再存 localStorage）。通知由 SignalNotifier 用同一套規則發送，
// 這裡的圖上標記必須照文件 §5 的規則、用 /api/daily/stock 的原始欄位逐日重算，兩邊才會一致。
// enabled = 使用者開關；active = 是否在會員上限內。任一為 false 都不畫標記。

export type CondOp = CustomSignalOp;
export type CondKind = CustomSignalKind;
export type CondSide = CustomSignalSide;
export type CustomCondition = CustomSignalCondition;

// 各條件型別的 UI 與預設值描述（Modal 直接吃這張表渲染）。
// defaults = 多方預設；shortDefaults = 空方分頁新增時覆蓋的預設（運算符與門檻取空方慣用方向）。
export const COND_META: Record<CondKind, {
  label: string;
  unit: string;
  periods?: number[];
  defaults: Partial<CustomCondition>;
  shortDefaults?: Partial<CustomCondition>;
  step?: number;
}> = {
  vol_ma: { label: '成交量 vs 均量', unit: '倍', periods: [5, 10, 20], defaults: { period: 5, op: 'gt', value: 1.5 }, shortDefaults: { op: 'lt', value: 1 }, step: 0.1 },
  insti_avg: { label: '外資/投信 日均買賣超', unit: '張', periods: [5, 10, 15, 20, 30], defaults: { entity: 'foreign', period: 10, op: 'gt', value: 1000 }, shortDefaults: { op: 'lt', value: -1000 } },
  margin_balance: { label: '融資餘額', unit: '張', defaults: { op: 'gt', value: 20000 }, shortDefaults: { op: 'lt', value: 20000 } },
  short_balance: { label: '融券餘額', unit: '張', defaults: { op: 'gt', value: 5000 }, shortDefaults: { op: 'lt', value: 5000 } },
  short_margin_ratio: { label: '券資比', unit: '%', defaults: { op: 'gt', value: 20 }, shortDefaults: { op: 'lt', value: 2 }, step: 0.5 },
  rsi: { label: 'RSI', unit: '', periods: [9, 14], defaults: { period: 14, op: 'gt', value: 50 }, shortDefaults: { op: 'lt', value: 40 }, step: 1 },
  macd_hist: { label: 'MACD 柱狀', unit: '', defaults: { op: 'gt', value: 0 }, shortDefaults: { op: 'lt', value: 0 }, step: 0.1 },
  bb_percent_b: { label: '布林 %b', unit: '', defaults: { op: 'gt', value: 0.75 }, shortDefaults: { op: 'lt', value: 0.5 }, step: 0.05 },
  kd_k: { label: 'KD 的 K 值', unit: '', defaults: { op: 'gt', value: 80 }, shortDefaults: { op: 'lt', value: 20 }, step: 1 },
  kd_cross: { label: 'KD 交叉', unit: '', defaults: { cross: 'golden' }, shortDefaults: { cross: 'death' } },
  price_ma: { label: '收盤價 vs 均線', unit: '', periods: [5, 10, 20], defaults: { period: 20, op: 'gt' }, shortDefaults: { op: 'lt' } },
};

// 功能開關：正式機以 VITE_FEATURE_CUSTOM_SIGNAL=false 整組隱藏（按鈕、標記都不出現）
export const CUSTOM_SIGNAL_FEATURE = import.meta.env.VITE_FEATURE_CUSTOM_SIGNAL === 'true';

// 舊版（存 localStorage 的單一全域條件組）：第一次開啟尚未設定的股票時帶入當草稿，之後移除
const LEGACY_STORAGE_KEY = 'kzone:custom-signal';

const genId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `c-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

function takeLegacyConditions(): CustomCondition[] | null {
  try {
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return null;
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    const parsed = JSON.parse(raw) as { conditions?: CustomCondition[] };
    const conditions = (parsed.conditions ?? [])
      .filter((c) => c && typeof c.id === 'string' && COND_META[c.kind])
      .map((c) => ({ ...c, side: c.side ?? 'long' } as CustomCondition));
    return conditions.length > 0 ? conditions : null;
  } catch {
    return null;
  }
}

export interface CustomSignalDraft {
  symbol: string;
  enabled: boolean;
  conditions: CustomCondition[];
}

export type SaveResult = { ok: true } | { ok: false; message: string };

const cmp = (op: CondOp, a: number, b: number) => (op === 'gt' ? a > b : a < b);
const num = (v: number | null | undefined): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

// 只送後端認得的欄位（文件 §2.2），避免 400 invalid conditions
function toPayload(c: CustomCondition): CustomCondition {
  const base = { id: c.id, side: c.side, kind: c.kind };
  switch (c.kind) {
    case 'vol_ma':
    case 'rsi':
      return { ...base, period: c.period, op: c.op, value: c.value };
    case 'insti_avg':
      return { ...base, entity: c.entity, period: c.period, op: c.op, value: c.value };
    case 'kd_cross':
      return { ...base, cross: c.cross };
    case 'price_ma':
      return { ...base, period: c.period, op: c.op };
    default:
      return { ...base, op: c.op, value: c.value };
  }
}

const needsValue = (kind: CondKind) => kind !== 'kd_cross' && kind !== 'price_ma';

// 用正規化後的 payload 比對草稿與已存設定是否相同
const fingerprint = (enabled: boolean, conditions: CustomCondition[]) =>
  JSON.stringify({ enabled, conditions: conditions.map(toPayload) });

function instiAvg(row: DailyDataItem, entity: 'foreign' | 'trust' | undefined, period: number | undefined): number | null {
  const e = entity === 'trust' ? 'trust' : 'foreign';
  switch (period) {
    case 5: return num(e === 'trust' ? row.trust_net_5d_avg : row.foreign_net_5d_avg);
    case 10: return num(e === 'trust' ? row.trust_net_10d_avg : row.foreign_net_10d_avg);
    case 15: return num(e === 'trust' ? row.trust_net_15d_avg : row.foreign_net_15d_avg);
    case 20: return num(e === 'trust' ? row.trust_net_20d_avg : row.foreign_net_20d_avg);
    case 30: return num(e === 'trust' ? row.trust_net_30d_avg : row.foreign_net_30d_avg);
    default: return null;
  }
}

const volMA = (row: DailyDataItem, period: number | undefined) =>
  num(period === 10 ? row.vol_ma10 : period === 20 ? row.vol_ma20 : row.vol_ma5);
const priceMA = (row: DailyDataItem, period: number | undefined) =>
  num(period === 5 ? row.ma5 : period === 10 ? row.ma10 : period === 20 ? row.ma20 : null);

// 文件 §5：T = 當日、P = 前一根 K 棒；任何欄位為 null → 不成立；gt / lt 嚴格比較；
// 運算元順序不可改（vol_ma{N} × value、short_margin_ratio × 100），和通知端在剛好等於門檻時才一致。
// KD 一律讀 stock.kdData（後端 kd_k / kd_d，只含 K、D 都有值的日子）；查不到 → 不成立
type KDByDate = Map<string, { k: number; d: number }>;

function passes(c: CustomCondition, i: number, rows: DailyDataItem[], kd: KDByDate): boolean {
  const T = rows[i];
  if (!T) return false;
  const op = c.op;
  const value = num(c.value);
  switch (c.kind) {
    case 'vol_ma': {
      const vol = num(T.volume);
      const base = volMA(T, c.period);
      if (!op || value == null || vol == null || base == null || base <= 0) return false;
      return cmp(op, vol, base * value);
    }
    case 'insti_avg': {
      const v = instiAvg(T, c.entity, c.period);
      return !!op && value != null && v != null && cmp(op, v, value);
    }
    case 'margin_balance': {
      const v = num(T.margin_balance);
      return !!op && value != null && v != null && cmp(op, v, value);
    }
    case 'short_balance': {
      const v = num(T.short_balance);
      return !!op && value != null && v != null && cmp(op, v, value);
    }
    case 'short_margin_ratio': {
      const v = num(T.short_margin_ratio);
      return !!op && value != null && v != null && cmp(op, v * 100, value);
    }
    case 'rsi': {
      const v = num(c.period === 9 ? T.rsi_9 : T.rsi_14);
      return !!op && value != null && v != null && cmp(op, v, value);
    }
    case 'macd_hist': {
      const v = num(T.macd_hist);
      return !!op && value != null && v != null && cmp(op, v, value);
    }
    case 'bb_percent_b': {
      const v = num(T.bb_percent_b);
      return !!op && value != null && v != null && cmp(op, v, value);
    }
    case 'kd_k': {
      const v = kd.get(T.trade_date)?.k ?? null;
      return !!op && value != null && v != null && cmp(op, v, value);
    }
    case 'kd_cross': {
      const P = rows[i - 1];
      if (!P) return false;
      const pKD = kd.get(P.trade_date), tKD = kd.get(T.trade_date);
      if (!pKD || !tKD) return false;
      const pk = pKD.k, pd = pKD.d, tk = tKD.k, td = tKD.d;
      return c.cross === 'death' ? pk > pd && tk < td : pk < pd && tk > td;
    }
    case 'price_ma': {
      const close = num(T.close);
      const ma = priceMA(T, c.period);
      return !!op && close != null && ma != null && cmp(op, close, ma);
    }
  }
}

export const useCustomSignalStore = defineStore('customSignal', () => {
  const stock = useStockStore();
  const auth = useAuthStore();

  // --- 後端資料 ---
  const items = ref<CustomSignalItem[]>([]);
  const maxStocks = ref(0);
  const maxConditionsPerSide = ref(0);
  const loaded = ref(false);
  const isLoading = ref(false);
  const loadError = ref<string | null>(null);

  // --- 編輯中的草稿（Modal 開啟時建立；按「儲存」才 PUT） ---
  const draft = ref<CustomSignalDraft | null>(null);
  const isSaving = ref(false);
  const isDeleting = ref(false);

  const currentSymbol = computed(() => stock.stockId);
  const saved = computed<CustomSignalItem | null>(
    () => items.value.find((i) => i.symbol === currentSymbol.value) ?? null
  );
  // 目前股票是否該畫自訂標記（並隱藏達比 B/S）
  const isActive = computed(() => {
    const s = saved.value;
    return CUSTOM_SIGNAL_FEATURE && !stock.isMarketView && !!s && s.enabled && s.active && s.conditions.length > 0;
  });
  // 已存但超過會員上限 → 提示「未生效」
  const isOverLimit = computed(() => !!saved.value && !saved.value.active);
  // 新增一檔會不會超過 max_stocks（覆寫既有設定不受限）；還沒載到上限時不擋，交給後端 409
  const canAddStock = computed(
    () => saved.value !== null || maxStocks.value === 0 || items.value.length < maxStocks.value
  );
  const isDirty = computed(() => {
    const d = draft.value;
    if (!d) return false;
    const base = saved.value ?? { enabled: false, conditions: [] };
    return fingerprint(d.enabled, d.conditions) !== fingerprint(base.enabled, base.conditions);
  });

  // --- 逐日判斷 ---
  const evaluate = (conditions: CustomCondition[]): SignalMarker[] => {
    const rows = stock.dailyRaw;
    if (rows.length === 0 || stock.isMarketView) return [];
    const longs = conditions.filter((c) => c.side === 'long');
    const shorts = conditions.filter((c) => c.side === 'short');
    if (longs.length === 0 && shorts.length === 0) return [];
    const kd: KDByDate = new Map(stock.kdData.map((d) => [d.time, d]));
    const out: SignalMarker[] = [];
    for (let i = 0; i < rows.length; i++) {
      const date = rows[i]!.trade_date;
      // 某一方：至少一個條件且全部成立；沒有條件 → 該方永不成立
      if (longs.length > 0 && longs.every((c) => passes(c, i, rows, kd))) out.push({ date, type: 'custom-long' });
      if (shorts.length > 0 && shorts.every((c) => passes(c, i, rows, kd))) out.push({ date, type: 'custom-short' });
    }
    return out;
  };

  const countOf = (markers: SignalMarker[]) => ({
    long: markers.filter((m) => m.type === 'custom-long').length,
    short: markers.filter((m) => m.type === 'custom-short').length,
  });

  // 圖上標記：以後端已儲存的設定為準（和通知同一份）
  const markers = computed<SignalMarker[]>(() => (isActive.value && saved.value ? evaluate(saved.value.conditions) : []));
  const matchCount = computed(() => countOf(markers.value));
  // 草稿預覽（儲存後才會畫到圖上）
  const draftMatchCount = computed(() => countOf(draft.value ? evaluate(draft.value.conditions) : []));

  // 每個草稿條件在最新一根 K 線的觀測值（Modal 顯示「今日值」幫助校準門檻）
  const latestValues = computed<Record<string, string>>(() => {
    const rows = stock.dailyRaw;
    const T = rows[rows.length - 1];
    const out: Record<string, string> = {};
    if (!T || !draft.value) return out;
    const tKD = stock.kdData.find((d) => d.time === T.trade_date);
    const fmt = (v: number | null | undefined, digits = 2) =>
      v == null || !Number.isFinite(v) ? '—' : v.toLocaleString('zh-TW', { maximumFractionDigits: digits });
    for (const c of draft.value.conditions) {
      switch (c.kind) {
        case 'vol_ma': {
          const base = volMA(T, c.period);
          const vol = num(T.volume);
          out[c.id] = vol != null && base ? `今日量 = 均量 × ${fmt(vol / base)}` : '今日值 —';
          break;
        }
        case 'insti_avg': out[c.id] = `今日值 ${fmt(instiAvg(T, c.entity, c.period), 0)} 張`; break;
        case 'margin_balance': out[c.id] = `今日值 ${fmt(num(T.margin_balance), 0)} 張`; break;
        case 'short_balance': out[c.id] = `今日值 ${fmt(num(T.short_balance), 0)} 張`; break;
        case 'short_margin_ratio': {
          const v = num(T.short_margin_ratio);
          out[c.id] = `今日值 ${fmt(v == null ? null : v * 100)} %`;
          break;
        }
        case 'rsi': out[c.id] = `今日值 ${fmt(num(c.period === 9 ? T.rsi_9 : T.rsi_14))}`; break;
        case 'macd_hist': out[c.id] = `今日值 ${fmt(num(T.macd_hist))}`; break;
        case 'bb_percent_b': out[c.id] = `今日值 ${fmt(num(T.bb_percent_b))}`; break;
        case 'kd_k': out[c.id] = `今日 K ${fmt(tKD?.k)}`; break;
        case 'kd_cross': out[c.id] = `今日 K ${fmt(tKD?.k)} / D ${fmt(tKD?.d)}`; break;
        case 'price_ma': out[c.id] = `今日收盤 ${fmt(num(T.close))}，MA${c.period ?? 20} ${fmt(priceMA(T, c.period))}`; break;
      }
    }
    return out;
  });

  // --- 載入 ---
  const clear = () => {
    items.value = [];
    maxStocks.value = 0;
    maxConditionsPerSide.value = 0;
    loaded.value = false;
    draft.value = null;
  };

  const load = async () => {
    if (!CUSTOM_SIGNAL_FEATURE) return;
    if (!auth.isLoggedIn) {
      clear();
      return;
    }
    isLoading.value = true;
    loadError.value = null;
    try {
      const data = await stockApi.getCustomSignals();
      items.value = (data.items ?? []).map((i) => ({ ...i, conditions: i.conditions ?? [] }));
      maxStocks.value = data.max_stocks;
      maxConditionsPerSide.value = data.max_conditions_per_side;
      loaded.value = true;
    } catch (e) {
      // 401 已由 apiFetch 統一處理（登出＋開登入 modal）
      if (!(e instanceof AuthError)) loadError.value = '無法載入自訂訊號設定，請稍後再試';
    } finally {
      isLoading.value = false;
    }
  };

  // --- 草稿編輯 ---
  const cloneConditions = (cs: CustomCondition[]) => cs.map((c) => ({ ...c }));

  // Modal 開啟 / 切換股票時建立草稿：有已存設定就複製一份，否則從舊版 localStorage 帶入或空白
  const beginEdit = () => {
    const symbol = currentSymbol.value;
    const s = saved.value;
    if (s) {
      draft.value = { symbol, enabled: s.enabled, conditions: cloneConditions(s.conditions) };
      return;
    }
    const legacy = loaded.value && items.value.length === 0 ? takeLegacyConditions() : null;
    draft.value = { symbol, enabled: false, conditions: legacy ? cloneConditions(legacy) : [] };
  };

  const discardEdit = () => {
    draft.value = null;
  };

  const sideCount = (side: CondSide) => draft.value?.conditions.filter((c) => c.side === side).length ?? 0;
  const canAddCondition = (side: CondSide) =>
    maxConditionsPerSide.value === 0 || sideCount(side) < maxConditionsPerSide.value;

  const addCondition = (kind: CondKind, side: CondSide) => {
    if (!draft.value || !canAddCondition(side)) return;
    const meta = COND_META[kind];
    // 空方分頁新增 → 套空方預設（運算符/門檻走空方慣用方向）
    const defaults = { ...meta.defaults, ...(side === 'short' ? meta.shortDefaults : undefined) };
    draft.value.conditions.push({ id: genId(), side, kind, ...defaults });
  };

  const removeCondition = (id: string) => {
    if (!draft.value) return;
    draft.value.conditions = draft.value.conditions.filter((c) => c.id !== id);
    if (draft.value.conditions.length === 0) draft.value.enabled = false;
  };

  const validateDraft = (d: CustomSignalDraft): string | null => {
    if (d.enabled && d.conditions.length === 0) return '啟用前請至少加入一個條件';
    const max = maxConditionsPerSide.value;
    if (max > 0 && (sideCount('long') > max || sideCount('short') > max)) return `多方、空方各最多 ${max} 個條件，請先刪減`;
    for (const c of d.conditions) {
      if (needsValue(c.kind) && num(c.value) == null) return `「${COND_META[c.kind].label}」的門檻請填入有效數字`;
    }
    return null;
  };

  const upsert = (item: CustomSignalItem) => {
    const idx = items.value.findIndex((i) => i.symbol === item.symbol);
    if (idx >= 0) {
      const prev = items.value[idx]!;
      items.value[idx] = { ...prev, ...item, name: item.name ?? prev.name, created_time: prev.created_time ?? item.created_time };
    } else {
      items.value.push({ ...item, name: item.name ?? (stock.stockName || undefined), created_time: item.created_time ?? item.updated_time ?? undefined });
    }
  };

  const save = async (): Promise<SaveResult> => {
    const d = draft.value;
    if (!d || isSaving.value) return { ok: false, message: '' };
    const invalid = validateDraft(d);
    if (invalid) return { ok: false, message: invalid };
    isSaving.value = true;
    try {
      const res = await stockApi.putCustomSignal(d.symbol, {
        enabled: d.enabled,
        conditions: d.conditions.map(toPayload)
      });
      upsert({ ...res, conditions: res.conditions ?? [] });
      // 以後端正規化後的結果為準
      if (draft.value && draft.value.symbol === d.symbol) {
        draft.value = { symbol: d.symbol, enabled: res.enabled, conditions: cloneConditions(res.conditions ?? []) };
      }
      trackEvent('custom_signal_save', {
        symbol: d.symbol,
        enabled: String(res.enabled),
        condition_count: res.conditions?.length ?? 0,
        active: String(res.active)
      });
      return { ok: true };
    } catch (e) {
      if (e instanceof AuthError) return { ok: false, message: '' };
      if (e instanceof ApiError) {
        const err = e.body?.error ?? '';
        if (e.status === 409) {
          if (typeof e.body?.limit === 'number') maxStocks.value = e.body.limit;
          void load(); // 畫面上沒滿卻 409 代表資料過期（例如別的裝置加過）
          return { ok: false, message: `自訂訊號最多 ${maxStocks.value} 檔，請先刪除其他股票的設定` };
        }
        if (e.status === 404) return { ok: false, message: '這檔股票目前不支援自訂訊號' };
        if (e.status === 400) {
          if (err === 'too many conditions') {
            void load();
            return { ok: false, message: `多方、空方各最多 ${maxConditionsPerSide.value || '上限'} 個條件，請先刪減` };
          }
          if (err === 'enabled requires conditions') return { ok: false, message: '啟用前請至少加入一個條件' };
          return { ok: false, message: '條件格式有誤，請檢查每個條件的數值' };
        }
      }
      return { ok: false, message: '儲存失敗，請稍後再試' };
    } finally {
      isSaving.value = false;
    }
  };

  // 完全移除這檔的設定；之後的設定會依序遞補 active，所以重新 GET 一次
  const remove = async (): Promise<SaveResult> => {
    const symbol = currentSymbol.value;
    if (isDeleting.value) return { ok: false, message: '' };
    isDeleting.value = true;
    try {
      await stockApi.deleteCustomSignal(symbol);
      items.value = items.value.filter((i) => i.symbol !== symbol);
      draft.value = { symbol, enabled: false, conditions: [] };
      trackEvent('custom_signal_delete', { symbol });
      void load();
      return { ok: true };
    } catch (e) {
      if (e instanceof AuthError) return { ok: false, message: '' };
      return { ok: false, message: '刪除失敗，請稍後再試' };
    } finally {
      isDeleting.value = false;
    }
  };

  // 登入 / 登出 / 換帳號時重新同步
  watch(() => auth.user?.email ?? null, () => load());
  void load();

  return {
    items,
    maxStocks,
    maxConditionsPerSide,
    loaded,
    isLoading,
    loadError,
    draft,
    isSaving,
    isDeleting,
    currentSymbol,
    saved,
    isActive,
    isOverLimit,
    canAddStock,
    isDirty,
    markers,
    matchCount,
    draftMatchCount,
    latestValues,
    load,
    beginEdit,
    discardEdit,
    sideCount,
    canAddCondition,
    addCondition,
    removeCondition,
    save,
    remove
  };
});
