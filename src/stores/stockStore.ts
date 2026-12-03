import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import axios from 'axios';
import type { StockData, FinMindResponse, CandlestickData, VolumeData, KDData, PriceMAData, RSIData, MACDData, BollingerData, InstitutionalData, TurnoverRateData, VolumeMAData, ForeignNetMAData, MarginData, ShortData, ShortMarginRatioData, HoldingPctData, MajorRetailHoldingData, FuturesOiData } from '../types';
import { useTechnicalAnalysis } from '../composables/useTechnicalAnalysis';
import { themeColor } from '../theme/palette';
import { stockApi, CHART_HISTORY_LIMIT, type AlphaPickItem, type PickType, type SellAlertItem, type Stock, type MarketData, type PeriodHoldingItem, type DailyDataItem } from '../api/stockApi';

const FINMIND_API_BASE = 'https://api.finmindtrade.com/api/v4/data';

// 大盤（加權指數）以這個哨符 symbol 走和個股相同的載入/路由流程
export const MARKET_SYMBOL = 'TAIEX';

// 大盤 (getMarket) 提供 OHLC / 成交量 / 外資 / 融資 / 期貨未平倉 / VIX / 當沖比例 / 均線 / KD。
// 其餘指標大盤無資料 → 在大盤模式下從圖表與「指標設定」面板一併隱藏。
// 大盤專屬指標（窗格 key 與設定 key 相同）→ 個股模式反過來隱藏。
export const MARKET_ONLY_KEYS = new Set<string>(['futuresOi', 'twVix', 'dayTradePct']);
export const MARKET_SUPPORTED_PANE_KEYS = new Set<string>(['volume', 'foreignNet', 'margin', 'kd', ...MARKET_ONLY_KEYS]);
export const MARKET_SUPPORTED_SETTING_KEYS = new Set<string>(['volume', 'foreignNet', 'marginBalance', 'marginChange', 'kd', ...MARKET_ONLY_KEYS]);

export type ApiSource = 'finmind' | 'darvish'

export interface SignalMarker {
  date: string
  type: 'buy' | 'sell' | 'custom-long' | 'custom-short'
  pickType?: PickType
}

// 週頻大戶/散戶持股 forward-fill 對齊到日 K 線：
// 每個交易日取「trade_date <= 當日」的最近一筆週資料，比率 *100 轉百分比。
function alignWeeklyHolding(
  daily: Array<{ trade_date: string }>,
  weekly: PeriodHoldingItem[]
): MajorRetailHoldingData[] {
  const sorted = [...weekly].sort((a, b) => a.trade_date.localeCompare(b.trade_date));
  let wi = 0;
  let major: number | null = null;
  let retail: number | null = null;
  return daily.map((d) => {
    while (wi < sorted.length && sorted[wi]!.trade_date <= d.trade_date) {
      const w = sorted[wi]!;
      major = w.major_ratio != null ? w.major_ratio * 100 : null;
      retail = w.retail_ratio != null ? w.retail_ratio * 100 : null;
      wi++;
    }
    return { time: d.trade_date, major, retail };
  });
}

export const useStockStore = defineStore('stock', () => {
  // State
  const stockId = ref<string>('2330');
  const stockName = ref<string>('');
  const stockData = ref<StockData[]>([]);
  const isLoading = ref<boolean>(false);
  const isPicksLoading = ref<boolean>(false);
  const error = ref<string | null>(null);

  // API Source
  const apiSource = ref<ApiSource>('darvish');

  // DarvishSignal API State
  const stockList = ref<Stock[]>([]);
  const alphaPicks = ref<AlphaPickItem[]>([]);
  const sellAlerts = ref<SellAlertItem[]>([]);
  const marketData = ref<MarketData[]>([]);
  const availableDates = ref<string[]>([]);
  const selectedDate = ref<string>('');
  const alphaPickDate = ref<string>('');
  const signalMarkers = ref<SignalMarker[]>([]);
  const isLoadingMarkers = ref<boolean>(false);
  // /api/daily/stock/:symbol 的原始欄位（由舊到新，與 stockData 同索引）。
  // 自訂訊號依後端規則（kd_k / ma5 / foreign_net_Nd_avg…）直接用原始值判斷，才能和通知一致。
  const dailyRaw = ref<DailyDataItem[]>([]);

  // 同步 hover 的時間點，用於所有圖表同步顯示 tooltip
  const syncedHoverTime = ref<string | null>(null);

  // 設置同步 hover 時間
  const setSyncedHoverTime = (time: string | null) => {
    syncedHoverTime.value = time;
  };

  const { calculateMA, calculateKD } = useTechnicalAnalysis();

  // Computed: Candlestick data for K-line chart
  // Filter out records with null/undefined OHLC values to prevent lightweight-charts errors
  const candlestickData = computed<CandlestickData[]>(() => {
    return stockData.value
      .filter((d) =>
        d.open != null && d.high != null && d.low != null && d.close != null &&
        !isNaN(d.open) && !isNaN(d.high) && !isNaN(d.low) && !isNaN(d.close)
      )
      .map((d) => ({
        time: d.time,
        open: d.open,
        high: d.high,
        low: d.low,
        close: d.close
      }));
  });

  // Computed: Volume data with colors
  // Filter out records with invalid data to stay in sync with candlestickData
  const volumeData = computed<VolumeData[]>(() => {
    return stockData.value
      .filter((d) =>
        d.open != null && d.high != null && d.low != null && d.close != null &&
        !isNaN(d.open) && !isNaN(d.high) && !isNaN(d.low) && !isNaN(d.close) &&
        d.volume != null && !isNaN(d.volume)
      )
      .map((d) => ({
        time: d.time,
        value: d.volume,
        color: d.close >= d.open ? themeColor('market-down') : themeColor('market-up')
      }));
  });

  // 價格均線與 KD：個股（ma5/ma10/ma20、kd_k/kd_d）與大盤（另有 ma60/ma120/ma240）都走後端欄位；
  // 後端沒有這兩組欄位的來源（FinMind、尚未部署新版的 /api/market）才退回前端自算。
  // kdData 只放 K、D 都有值的日子；缺值日查不到 → 自訂訊號視為資料不足。
  const priceMAData = ref<PriceMAData[]>([]);
  const kdData = ref<KDData[]>([]);

  const computeLocalPriceIndicators = (data: StockData[], withLongMA = false) => {
    const ma5 = calculateMA(data, 5);
    const ma10 = calculateMA(data, 10);
    const ma20 = calculateMA(data, 20);
    const long = withLongMA
      ? { ma60: calculateMA(data, 60), ma120: calculateMA(data, 120), ma240: calculateMA(data, 240) }
      : null;
    priceMAData.value = data.map((d, i) => ({
      time: d.time,
      ma5: ma5[i] ?? null,
      ma10: ma10[i] ?? null,
      ma20: ma20[i] ?? null,
      ...(long && {
        ma60: long.ma60[i] ?? null,
        ma120: long.ma120[i] ?? null,
        ma240: long.ma240[i] ?? null
      })
    }));
    kdData.value = calculateKD(data, 9, 3, 3);
  };

  // API-provided indicators (computed from raw stockData with API fields)
  const rsiData = ref<RSIData[]>([]);
  const macdData = ref<MACDData[]>([]);
  const bollingerData = ref<BollingerData[]>([]);
  const institutionalData = ref<InstitutionalData[]>([]);
  const turnoverRateData = ref<TurnoverRateData[]>([]);
  const volumeMAData = ref<VolumeMAData[]>([]);
  const foreignNetMAData = ref<ForeignNetMAData[]>([]);
  const marginData = ref<MarginData[]>([]);
  const shortData = ref<ShortData[]>([]);
  const shortMarginRatioData = ref<ShortMarginRatioData[]>([]);
  // 融資維持率（%，已 ×100）；個股專屬，缺漏日為 null
  const marginMaintRatioData = ref<ShortMarginRatioData[]>([]);
  const foreignHoldingPctData = ref<HoldingPctData[]>([]);
  const instiHoldingPctData = ref<HoldingPctData[]>([]);
  const majorRetailHoldingData = ref<MajorRetailHoldingData[]>([]);
  // 大盤專屬：期貨未平倉（口）、台指 VIX、當沖賣出金額佔比（%，已 ×100）
  const futuresOiData = ref<FuturesOiData[]>([]);
  const twVixData = ref<TurnoverRateData[]>([]);
  const dayTradePctData = ref<TurnoverRateData[]>([]);

  const clearMarketOnlyData = () => {
    futuresOiData.value = [];
    twVixData.value = [];
    dayTradePctData.value = [];
  };

  // 大盤是否為目前主圖檢視的標的
  const isMarketView = computed(() => stockId.value === MARKET_SYMBOL);

  // 載入大盤（加權指數）到主圖，沿用個股的 stockData / 指標陣列結構，
  // 只填大盤有資料的欄位（OHLC、量、外資、融資），其餘清空。
  const loadMarketView = async () => {
    isLoading.value = true;
    error.value = null;
    signalMarkers.value = [];
    dailyRaw.value = [];
    stockName.value = '加權指數';
    try {
      const data = await stockApi.getMarket(CHART_HISTORY_LIMIT); // newest-first
      const sorted = [...data].reverse();
      stockData.value = sorted.map((m) => ({
        time: m.trade_date,
        open: m.taiex_open,
        high: m.taiex_high,
        low: m.taiex_low,
        close: m.taiex_close,
        volume: m.total_volume
      }));
      stockId.value = MARKET_SYMBOL;

      // 均線 / KD：後端用完整歷史算好，直接用（自己用 limit 筆資料算不出 ma240）。
      // 後端尚未部署新版的環境整批都沒有這些 key → 才退回前端自算。
      const hasBackendIndicators = sorted.some((m) => m.ma5 !== undefined || m.kd_k !== undefined);
      if (hasBackendIndicators) {
        priceMAData.value = sorted.map((m) => ({
          time: m.trade_date,
          ma5: m.ma5 ?? null,
          ma10: m.ma10 ?? null,
          ma20: m.ma20 ?? null,
          ma60: m.ma60 ?? null,
          ma120: m.ma120 ?? null,
          ma240: m.ma240 ?? null
        }));
        kdData.value = sorted.flatMap((m) =>
          m.kd_k != null && m.kd_d != null ? [{ time: m.trade_date, k: m.kd_k, d: m.kd_d }] : []
        );
      } else {
        computeLocalPriceIndicators(stockData.value, true);
      }

      // 外資買賣超（金額）、融資餘額/增減 — 大盤有資料
      institutionalData.value = sorted.map((m) => ({
        time: m.trade_date,
        foreign: m.foreign_net ?? 0,
        trust: 0,
        dealer: 0
      }));
      marginData.value = sorted.map((m) => ({
        time: m.trade_date,
        balance: m.margin_balance ?? null,
        change: m.margin_balance_change ?? null
      }));

      // 新欄位在後端未部署新版的環境是 undefined → 一律 ?? null，缺漏日顯示「--」不當 0
      futuresOiData.value = sorted.map((m) => ({
        time: m.trade_date,
        foreign: m.txf_foreign_oi_net ?? null,
        total: m.txf_total_oi_net ?? null
      }));
      twVixData.value = sorted.map((m) => ({ time: m.trade_date, value: m.tw_vix_close ?? null }));
      dayTradePctData.value = sorted.map((m) => ({
        time: m.trade_date,
        value: m.day_trade_sell_amount_pct != null ? m.day_trade_sell_amount_pct * 100 : null
      }));

      // 大盤底部 / 頭部訊號 → 與個股 alpha pick / sell 相同的 B / S 箭頭。
      // 兩者可能同日為 true，各自獨立判斷、兩個都畫。
      signalMarkers.value = sorted.flatMap((m) => [
        ...(m.sig_bottom ?? false ? [{ date: m.trade_date, type: 'buy' as const }] : []),
        ...(m.sig_top ?? false ? [{ date: m.trade_date, type: 'sell' as const }] : [])
      ]);

      // 大盤無資料的指標 → 清空（窗格與設定面板會一併隱藏）
      rsiData.value = [];
      macdData.value = [];
      bollingerData.value = [];
      turnoverRateData.value = [];
      volumeMAData.value = [];
      foreignNetMAData.value = [];
      shortData.value = [];
      shortMarginRatioData.value = [];
      marginMaintRatioData.value = [];
      foreignHoldingPctData.value = [];
      instiHoldingPctData.value = [];
      majorRetailHoldingData.value = [];
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to fetch market data';
      console.error('Error loading market view:', err);
    } finally {
      isLoading.value = false;
    }
  };

  // 把使用者輸入（代碼或中文名稱，例如「東元」）解析成股票代碼。
  // 代碼直接回傳；名稱以收錄清單比對：完全相同 > 開頭相符 > 包含，找不到回傳 null。
  const resolveSymbol = async (query: string): Promise<string | null> => {
    const q = query.trim();
    if (!q) return null;
    if (q === MARKET_SYMBOL || /^[0-9A-Za-z]+$/.test(q)) return q.toUpperCase();
    if (stockList.value.length === 0) await fetchStockList();
    const list = stockList.value;
    const hit =
      list.find((s) => s.name === q) ??
      list.find((s) => s.name.startsWith(q)) ??
      list.find((s) => s.name.includes(q));
    return hit?.symbol ?? null;
  };

  // Actions
  const fetchStockData = async (rawId: string, startDate?: string) => {
    const id = await resolveSymbol(rawId);
    if (!id) {
      error.value = `找不到「${rawId.trim()}」，請輸入股票代碼或完整名稱`;
      return;
    }
    if (id === MARKET_SYMBOL) {
      await loadMarketView();
      return;
    }

    isLoading.value = true;
    error.value = null;
    signalMarkers.value = [];
    stockName.value = '';
    clearMarketOnlyData();

    if (apiSource.value === 'darvish') {
      try {
        // Fetch up to 500 trading records with stock info and holdings in parallel.
        const [stockInfo, data, holdingRaw] = await Promise.all([
          stockApi.getStockBySymbol(id).catch(() => null),
          stockApi.getStockHistory(id, CHART_HISTORY_LIMIT),
          stockApi.getPeriodHolding(id).catch(() => [] as PeriodHoldingItem[])
        ]);

        if (stockInfo) {
          stockName.value = stockInfo.name;
        }
        // API returns newest-first, reverse to oldest-first for the chart
        const sorted = [...data].reverse();
        stockData.value = sorted.map((item) => ({
          time: item.trade_date,
          open: item.open,
          high: item.high,
          low: item.low,
          close: item.close,
          volume: item.volume,
          price_limit_up: item.price_limit_up,
          price_limit_down: item.price_limit_down
        }));
        stockId.value = id;
        dailyRaw.value = sorted;

        // Extract API-provided indicators
        priceMAData.value = sorted.map((item) => ({
          time: item.trade_date,
          ma5: item.ma5 ?? null,
          ma10: item.ma10 ?? null,
          ma20: item.ma20 ?? null
        }));

        kdData.value = sorted.flatMap((item) =>
          item.kd_k != null && item.kd_d != null
            ? [{ time: item.trade_date, k: item.kd_k, d: item.kd_d }]
            : []
        );

        rsiData.value = sorted.map((item) => ({
          time: item.trade_date,
          rsi9: item.rsi_9 ?? null,
          rsi14: item.rsi_14 ?? null
        }));

        macdData.value = sorted.map((item) => ({
          time: item.trade_date,
          macd: item.macd ?? null,
          signal: item.macd_signal ?? null,
          histogram: item.macd_hist ?? null
        }));

        bollingerData.value = sorted.map((item) => ({
          time: item.trade_date,
          upper: item.bb_upper ?? null,
          middle: item.bb_middle ?? null,
          lower: item.bb_lower ?? null,
          percentB: item.bb_percent_b ?? null
        }));

        institutionalData.value = sorted.map((item) => ({
          time: item.trade_date,
          foreign: item.foreign_net ?? 0,
          trust: item.trust_net ?? 0,
          dealer: item.dealer_net ?? 0
        }));

        turnoverRateData.value = sorted.map((item) => ({
          time: item.trade_date,
          value: item.turnover_rate != null ? item.turnover_rate * 100 : null
        }));

        volumeMAData.value = sorted.map((item) => ({
          time: item.trade_date,
          ma5: item.vol_ma5 ?? null,
          ma10: item.vol_ma10 ?? null,
          ma20: item.vol_ma20 ?? null
        }));

        foreignNetMAData.value = sorted.map((item) => ({
          time: item.trade_date,
          avg5: item.foreign_net_5d_avg ?? null,
          avg10: item.foreign_net_10d_avg ?? null,
          avg15: item.foreign_net_15d_avg ?? null,
          avg30: item.foreign_net_30d_avg ?? null
        }));

        marginData.value = sorted.map((item, i, arr) => {
          const prev = i > 0 ? arr[i - 1]?.margin_balance ?? null : null;
          const cur = item.margin_balance ?? null;
          return {
            time: item.trade_date,
            balance: cur,
            change: cur != null && prev != null ? cur - prev : null
          };
        });

        shortData.value = sorted.map((item, i, arr) => {
          const prev = i > 0 ? arr[i - 1]?.short_balance ?? null : null;
          const cur = item.short_balance ?? null;
          return {
            time: item.trade_date,
            balance: cur,
            change: cur != null && prev != null ? cur - prev : null
          };
        });

        shortMarginRatioData.value = sorted.map((item) => ({
          time: item.trade_date,
          value: item.short_margin_ratio != null ? item.short_margin_ratio * 100 : null
        }));

        // 融資維持率是比率（1.6805 → 168.05%）；無融資餘額 / 缺漏日 / 後端未部署新版 → null，不當 0
        marginMaintRatioData.value = sorted.map((item) => ({
          time: item.trade_date,
          value: item.margin_maint_ratio != null ? item.margin_maint_ratio * 100 : null
        }));

        foreignHoldingPctData.value = sorted.map((item) => ({
          time: item.trade_date,
          value: item.foreign_holding_pct != null ? item.foreign_holding_pct * 100 : null
        }));

        instiHoldingPctData.value = sorted.map((item) => ({
          time: item.trade_date,
          value: item.insti_holding_pct != null ? item.insti_holding_pct * 100 : null
        }));

        // 大戶 / 散戶持股 (週資料 forward-fill 對齊到日 K 線，供 MRH 指標窗格使用)
        majorRetailHoldingData.value = alignWeeklyHolding(sorted, holdingRaw);

        // Fetch signal markers in background
        fetchSignalMarkers(id);
      } catch (err) {
        error.value = err instanceof Error ? err.message : 'Failed to fetch from DarvishSignal API';
        console.error('Error fetching from DarvishSignal:', err);
      } finally {
        isLoading.value = false;
      }
    } else {
      // Use FinMind API
      const start = startDate ?? getDefaultStartDate();
      try {
        const response = await axios.get<FinMindResponse>(FINMIND_API_BASE, {
          params: {
            dataset: 'TaiwanStockPrice',
            data_id: id,
            start_date: start
          }
        });

        if (response.data.status !== 200) {
          throw new Error(response.data.msg || 'API request failed');
        }

        stockData.value = response.data.data.map((item) => ({
          time: item.date,
          open: item.open,
          high: item.max,
          low: item.min,
          close: item.close,
          volume: item.Trading_Volume
        }));

        stockId.value = id;
        dailyRaw.value = [];
        computeLocalPriceIndicators(stockData.value);
      } catch (err) {
        error.value = err instanceof Error ? err.message : 'Failed to fetch stock data';
        console.error('Error fetching stock data:', err);
      } finally {
        isLoading.value = false;
      }
    }
  };

  const searchStock = async (query: string) => {
    if (!query.trim()) return;
    await fetchStockData(query);
  };

  // Fetch buy/sell signal markers for the K-line chart
  const fetchSignalMarkers = async (symbol: string) => {
    isLoadingMarkers.value = true;
    try {
      // Fetch picks and sells for the stock in parallel
      const [picksResp, sellsResp] = await Promise.all([
        stockApi.getAlphaPickByStock(symbol).catch(() => null),
        stockApi.getSellByStock(symbol).catch(() => null),
      ]);

      const picks = picksResp?.records ?? [];
      const sells = sellsResp?.records ?? [];

      // Use Map to deduplicate by date (sell takes priority if both exist on same date)
      const markerMap = new Map<string, SignalMarker>();
      for (const p of picks) {
        markerMap.set(p.trade_date, { date: p.trade_date, type: 'buy', pickType: p.pick_type });
      }
      for (const s of sells) {
        // Sell overwrites buy if on same date (sell is more urgent)
        markerMap.set(s.trade_date, { date: s.trade_date, type: 'sell' });
      }

      // Convert to array and sort by date ascending
      const markers = Array.from(markerMap.values());
      markers.sort((a, b) => a.date.localeCompare(b.date));
      signalMarkers.value = markers;
    } catch (err) {
      console.error('Error fetching signal markers:', err);
    } finally {
      isLoadingMarkers.value = false;
    }
  };

  // DarvishSignal API Actions
  const fetchStockList = async () => {
    try {
      stockList.value = await stockApi.getStockList();
    } catch (err) {
      console.error('Error fetching stock list:', err);
    }
  };

  const fetchAlphaPicks = async (date?: string) => {
    isPicksLoading.value = true;
    try {
      const resp = date
        ? await stockApi.getAlphaPickByDate(date)
        : await stockApi.getAlphaPickLatest();
      alphaPicks.value = resp.picks;
      alphaPickDate.value = resp.trade_date;
    } catch (err) {
      // 該日沒有 alpha pick（例如新一天但訊號未算）→ 顯示空清單而非舊資料
      alphaPicks.value = [];
      alphaPickDate.value = date ?? '';
      console.warn('No Alpha Picks for', date ?? 'latest', err);
    } finally {
      isPicksLoading.value = false;
    }
  };

  const fetchSellAlerts = async (date?: string) => {
    isPicksLoading.value = true;
    try {
      const resp = date
        ? await stockApi.getSellByDate(date)
        : await stockApi.getSellLatest();
      sellAlerts.value = resp.sells;
    } catch (err) {
      // 該日沒有 sell alert → 顯示空清單而非舊資料
      sellAlerts.value = [];
      console.warn('No Sell Alerts for', date ?? 'latest', err);
    } finally {
      isPicksLoading.value = false;
    }
  };

  const fetchAvailableDates = async () => {
    try {
      const [alphaDates, mkt] = await Promise.all([
        stockApi.getAlphaPickDates(60).catch(() => [] as string[]),
        marketData.value.length > 0
          ? Promise.resolve(marketData.value)
          : stockApi.getMarket(60).catch(() => [] as MarketData[])
      ]);
      if (marketData.value.length === 0 && mkt.length > 0) {
        marketData.value = mkt;
      }
      const marketDates = marketData.value.map((m) => m.trade_date);
      // Merge + dedupe + sort newest first (string compare works for YYYY-MM-DD)
      const merged = Array.from(new Set([...marketDates, ...alphaDates]))
        .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
      availableDates.value = merged;
      if (merged.length > 0) {
        selectedDate.value = merged[0] as string;
      }
    } catch (err) {
      console.error('Error fetching available dates:', err);
    }
  };

  const setApiSource = (source: ApiSource) => {
    apiSource.value = source;
  };

  const fetchMarketData = async (limit = 60) => {
    try {
      marketData.value = await stockApi.getMarket(limit);
    } catch (err) {
      console.error('Error fetching market data:', err);
    }
  };

  const getDefaultStartDate = (): string => {
    const date = new Date();
    date.setFullYear(date.getFullYear() - 1);
    return date.toISOString().split('T')[0] ?? '';
  };

  return {
    // State
    stockId,
    stockName,
    stockData,
    isLoading,
    isPicksLoading,
    isLoadingMarkers,
    error,
    apiSource,
    stockList,
    alphaPicks,
    sellAlerts,
    marketData,
    availableDates,
    selectedDate,
    alphaPickDate,
    signalMarkers,
    dailyRaw,
    syncedHoverTime,
    isMarketView,
    // Computed
    candlestickData,
    volumeData,
    priceMAData,
    kdData,
    rsiData,
    macdData,
    bollingerData,
    institutionalData,
    turnoverRateData,
    volumeMAData,
    foreignNetMAData,
    marginData,
    shortData,
    shortMarginRatioData,
    marginMaintRatioData,
    foreignHoldingPctData,
    instiHoldingPctData,
    majorRetailHoldingData,
    futuresOiData,
    twVixData,
    dayTradePctData,
    // Actions
    fetchStockData,
    searchStock,
    fetchStockList,
    resolveSymbol,
    fetchAlphaPicks,
    fetchSellAlerts,
    fetchAvailableDates,
    fetchMarketData,
    setApiSource,
    fetchSignalMarkers,
    setSyncedHoverTime,
  };
});
