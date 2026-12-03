<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useStockStore, MARKET_SYMBOL } from '../stores/stockStore';

const router = useRouter();
const store = useStockStore();
const expanded = ref(false);

// 點「看 K 線」→ 導向 /app/TAIEX，主圖以個股相同方式載入大盤
const viewMarketChart = () => {
  router.push({ name: 'app', params: { symbol: MARKET_SYMBOL } });
};

onMounted(() => {
  if (store.marketData.length === 0) {
    store.fetchMarketData();
  }
});

// API 為新到舊；用 selectedDate 對齊，否則用最新
const currentIdx = computed(() => {
  if (store.marketData.length === 0) return -1;
  const target = store.selectedDate;
  if (target) {
    const idx = store.marketData.findIndex(d => d.trade_date === target);
    if (idx >= 0) return idx;
  }
  return 0;
});

const current = computed(() => {
  const idx = currentIdx.value;
  return idx >= 0 ? store.marketData[idx] : null;
});

const previous = computed(() => {
  const idx = currentIdx.value;
  return idx >= 0 ? store.marketData[idx + 1] ?? null : null;
});

const priceChange = computed(() => {
  if (!current.value || !previous.value) return null;
  const cur = current.value.taiex_close;
  const prev = previous.value.taiex_close;
  if (cur == null || prev == null || !Number.isFinite(cur) || !Number.isFinite(prev) || prev === 0) {
    return null;
  }
  const change = cur - prev;
  const pct = (change / prev) * 100;
  return { value: change, percent: pct, isPositive: change >= 0 };
});

// Sparkline: 取 current 起算往前 20 天，反轉成由舊到新
const SPARK_W = 220;
const SPARK_H = 32;
const SPARK_LEN = 20;

const sparkline = computed(() => {
  const idx = currentIdx.value;
  if (idx < 0) return null;
  const slice = store.marketData.slice(idx, idx + SPARK_LEN).slice().reverse();
  if (slice.length < 2) return null;
  const values = slice.map(d => d.taiex_close);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const points = values.map((v, i) => {
    const x = (i / (values.length - 1)) * SPARK_W;
    const y = SPARK_H - ((v - min) / range) * SPARK_H;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const first = values[0]!;
  const last = values[values.length - 1]!;
  const trendUp = last >= first;
  return {
    polyline: points.join(' '),
    areaPath: `M0,${SPARK_H} L${points.join(' L')} L${SPARK_W},${SPARK_H} Z`,
    trendUp,
    days: slice.length
  };
});

// 振幅 = (high - low) / open * 100
const amplitude = computed(() => {
  const c = current.value;
  if (!c || c.taiex_open == null || c.taiex_high == null || c.taiex_low == null) return null;
  if (!Number.isFinite(c.taiex_open) || c.taiex_open <= 0) return null;
  const amp = ((c.taiex_high - c.taiex_low) / c.taiex_open) * 100;
  return Number.isFinite(amp) ? amp : null;
});

const DASH = '—';

const formatTaiex = (v: number | null | undefined) =>
  v == null || !Number.isFinite(v)
    ? DASH
    : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const formatYi = (v: number | null | undefined): string => {
  if (v == null || !Number.isFinite(v)) return DASH;
  const yi = v / 1e8;
  const abs = Math.abs(yi);
  const decimals = abs >= 100 ? 0 : 2;
  return yi.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
};

const formatVolume = (v: number | null | undefined): string => {
  if (v == null || !Number.isFinite(v)) return DASH;
  if (v >= 1e12) {
    return (v / 1e12).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' 兆';
  }
  return (v / 1e8).toLocaleString('en-US', { maximumFractionDigits: 0 }) + ' 億';
};

const formatDate = (dateStr: string) => {
  const date = new Date(dateStr + 'T00:00:00');
  return date.toLocaleDateString('zh-TW');
};

// 口數：千分位整數，負號保留（負 = 淨空單）
const formatLots = (v: number | null | undefined): string =>
  v == null || !Number.isFinite(v) ? DASH : v.toLocaleString('en-US', { maximumFractionDigits: 0 });

// 當沖賣出金額佔比是比率（0.4725 → 47.25%）
const formatRatioPct = (v: number | null | undefined): string =>
  v == null || !Number.isFinite(v) ? DASH : (v * 100).toFixed(2);

const formatVix = (v: number | null | undefined): string =>
  v == null || !Number.isFinite(v) ? DASH : v.toFixed(2);

const upColor = 'var(--ds-market-up)';
const downColor = 'var(--ds-market-down)';
const flowColor = (v: number) => (v >= 0 ? upColor : downColor);
</script>

<template>
  <div class="market-card" v-if="current">
    <div
      class="card-header clickable"
      @click="expanded = !expanded"
      :title="expanded ? '收合' : '展開 OHLC 詳情'"
    >
      <span class="label">加權指數 TAIEX</span>
      <span class="header-right">
        <button
          class="kline-btn"
          :class="{ 'kline-btn-active': store.isMarketView }"
          :title="store.isMarketView ? '主圖已顯示大盤 K 線' : '在主圖顯示大盤 K 線'"
          @click.stop="viewMarketChart"
        >
          <svg width="11" height="11" viewBox="0 0 16 16" fill="none">
            <path d="M2 14V2M2 14h12" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
            <rect x="4.5" y="6" width="2" height="5" rx="0.4" fill="currentColor" />
            <rect x="8" y="3.5" width="2" height="7.5" rx="0.4" fill="currentColor" />
            <rect x="11.5" y="8" width="2" height="3" rx="0.4" fill="currentColor" />
          </svg>
          K 線
        </button>
        <span class="date">{{ formatDate(current.trade_date) }}</span>
        <svg
          class="chevron"
          :class="{ 'chevron-open': expanded }"
          width="10" height="10" viewBox="0 0 10 10"
        >
          <path d="M2 4l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </span>
    </div>

    <div class="price-block">
      <div class="price">{{ formatTaiex(current.taiex_close) }}</div>
      <div
        v-if="priceChange"
        class="change"
        :style="{ color: priceChange.isPositive ? upColor : downColor }"
      >
        <span class="arrow">{{ priceChange.isPositive ? '▲' : '▼' }}</span>
        {{ priceChange.isPositive ? '+' : '' }}{{ formatTaiex(priceChange.value) }}
        ({{ priceChange.isPositive ? '+' : '' }}{{ priceChange.percent.toFixed(2) }}%)
      </div>
      <!-- 大盤底部 / 頭部訊號（可能同日都成立，兩個都顯示） -->
      <span v-if="current.sig_bottom ?? false" class="sig-chip sig-bottom" title="大盤底部訊號">底部訊號</span>
      <span v-if="current.sig_top ?? false" class="sig-chip sig-top" title="大盤頭部訊號">頭部訊號</span>
    </div>

    <!-- Sparkline -->
    <div v-if="sparkline" class="sparkline-wrap">
      <svg :viewBox="`0 0 ${SPARK_W} ${SPARK_H}`" :width="SPARK_W" :height="SPARK_H" preserveAspectRatio="none">
        <path
          :d="sparkline.areaPath"
          :style="{ fill: sparkline.trendUp ? upColor : downColor }"
          opacity="0.12"
        />
        <polyline
          :points="sparkline.polyline"
          fill="none"
          :style="{ stroke: sparkline.trendUp ? upColor : downColor }"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
      <span class="spark-label">近 {{ sparkline.days }} 日走勢</span>
    </div>

    <!-- Expandable: OHLC + 振幅 -->
    <div v-if="expanded" class="ohlc-block">
      <div class="ohlc-row">
        <span class="stat-label">開盤</span>
        <span class="stat-value">{{ formatTaiex(current.taiex_open) }}</span>
      </div>
      <div class="ohlc-row">
        <span class="stat-label">最高</span>
        <span class="stat-value" :style="{ color: upColor }">{{ formatTaiex(current.taiex_high) }}</span>
      </div>
      <div class="ohlc-row">
        <span class="stat-label">最低</span>
        <span class="stat-value" :style="{ color: downColor }">{{ formatTaiex(current.taiex_low) }}</span>
      </div>
      <div class="ohlc-row" v-if="amplitude !== null">
        <span class="stat-label">振幅</span>
        <span class="stat-value">{{ amplitude.toFixed(2) }}%</span>
      </div>
    </div>

    <div class="stats">
      <div class="stat-row">
        <span class="stat-label">成交金額</span>
        <span class="stat-value">
          <span class="num">{{ formatVolume(current.total_volume).split(' ')[0] }}</span>
          <span class="unit">{{ formatVolume(current.total_volume).split(' ')[1] }}</span>
        </span>
      </div>
      <div class="stat-row">
        <span class="stat-label">外資買賣</span>
        <span class="stat-value" :style="{ color: flowColor(current.foreign_net) }">
          <span class="num">{{ current.foreign_net >= 0 ? '+' : '' }}{{ formatYi(current.foreign_net) }}</span>
          <span class="unit">億</span>
        </span>
      </div>
      <div class="stat-row">
        <span class="stat-label">融資增減</span>
        <span class="stat-value" :style="{ color: flowColor(current.margin_balance_change) }">
          <span class="num">{{ current.margin_balance_change >= 0 ? '+' : '' }}{{ formatYi(current.margin_balance_change) }}</span>
          <span class="unit">億</span>
        </span>
      </div>
      <div class="stat-row">
        <span class="stat-label">融資餘額</span>
        <span class="stat-value">
          <span class="num">{{ formatYi(current.margin_balance) }}</span>
          <span class="unit">億</span>
        </span>
      </div>
      <div class="stat-row">
        <span class="stat-label">外資期貨未平倉</span>
        <span
          class="stat-value"
          :style="current.txf_foreign_oi_net != null ? { color: flowColor(current.txf_foreign_oi_net) } : undefined"
        >
          <span class="num">{{ formatLots(current.txf_foreign_oi_net) }}</span>
          <span class="unit">口</span>
        </span>
      </div>
      <div class="stat-row">
        <span class="stat-label">台指 VIX</span>
        <span class="stat-value">
          <span class="num">{{ formatVix(current.tw_vix_close) }}</span>
          <span class="unit"></span>
        </span>
      </div>
      <div class="stat-row">
        <span class="stat-label">當沖比例</span>
        <span class="stat-value">
          <span class="num">{{ formatRatioPct(current.day_trade_sell_amount_pct) }}</span>
          <span class="unit">%</span>
        </span>
      </div>
    </div>
  </div>

  <div v-else class="market-card market-card-loading">
    <div class="card-header">
      <span class="label">加權指數 TAIEX</span>
    </div>
    <div class="loading-text">載入中...</div>
  </div>
</template>

<style scoped>
.market-card {
  background: linear-gradient(135deg, var(--ds-bg-brand-panel-alt) 0%, var(--ds-bg-brand-panel) 100%);
  border-bottom: 1px solid var(--ds-border-brand);
  padding: 12px 16px;
  color: var(--ds-fg);
  flex-shrink: 0;
}

.card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}

.card-header.clickable {
  cursor: pointer;
  user-select: none;
}

.card-header.clickable:hover .label {
  color: var(--ds-brand-gold);
}

.header-right {
  display: flex;
  align-items: center;
  gap: 6px;
}

.kline-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 7px;
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--ds-fg-label);
  background: color-mix(in srgb, var(--ds-bg-brand-deep) 35%, transparent);
  border: 1px solid color-mix(in srgb, var(--ds-accent) 40%, transparent);
  border-radius: 4px;
  cursor: pointer;
  transition: color 0.15s, background 0.15s, border-color 0.15s;
}

.kline-btn:hover {
  color: var(--ds-fg-strong);
  background: color-mix(in srgb, var(--ds-accent) 35%, transparent);
  border-color: var(--ds-accent);
}

.kline-btn-active {
  color: var(--ds-fg-on-accent);
  background: var(--ds-accent);
  border-color: var(--ds-accent);
}

.label {
  font-size: 0.8125rem;
  color: var(--ds-fg-gold-muted);
  letter-spacing: 0.05em;
  font-weight: 600;
  transition: color 0.15s;
}

.date {
  font-size: 0.8125rem;
  color: var(--ds-fg-label);
}

.chevron {
  color: var(--ds-fg-label);
  transition: transform 0.2s;
}

.chevron-open {
  transform: rotate(180deg);
}

.price-block {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}

.price {
  font-size: 1.5rem;
  font-weight: 700;
  color: var(--ds-fg-strong);
  font-variant-numeric: tabular-nums;
}

.change {
  font-size: 0.85rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.arrow {
  font-size: 0.8125rem;
  margin-right: 2px;
}

.sparkline-wrap {
  position: relative;
  margin-bottom: 12px;
  padding-bottom: 14px;
}

.sparkline-wrap svg {
  display: block;
  width: 100%;
}

.spark-label {
  position: absolute;
  bottom: 0;
  right: 0;
  font-size: 0.8125rem;
  color: var(--ds-fg-secondary);
  white-space: nowrap;
}

.ohlc-block {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px 12px;
  padding: 8px 0;
  margin-bottom: 4px;
  border-top: 1px solid color-mix(in srgb, var(--ds-border-brand) 50%, transparent);
  border-bottom: 1px solid color-mix(in srgb, var(--ds-border-brand) 50%, transparent);
}

.ohlc-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 0.875rem;
}

.stats {
  display: flex;
  flex-direction: column;
  gap: 4px;
  border-top: 1px solid color-mix(in srgb, var(--ds-border-brand) 50%, transparent);
  padding-top: 8px;
}

.stat-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 0.875rem;
}

.stat-label {
  color: var(--ds-fg-label);
}

.stat-value {
  color: var(--ds-fg);
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  display: inline-flex;
  align-items: baseline;
  gap: 3px;
}

.stat-value .num {
  text-align: right;
}

.stat-value .unit {
  font-size: 0.8125rem;
  color: var(--ds-fg-secondary);
  font-weight: 400;
  min-width: 1.5em;
  text-align: left;
}

.sig-chip {
  align-self: center;
  padding: 1px 6px;
  font-size: 0.75rem;
  font-weight: 600;
  border-radius: 4px;
  border: 1px solid currentColor;
}

.sig-bottom {
  color: var(--ds-chart-buy);
  background: color-mix(in srgb, var(--ds-chart-buy) 15%, transparent);
}

.sig-top {
  color: var(--ds-chart-sell);
  background: color-mix(in srgb, var(--ds-chart-sell) 15%, transparent);
}

.market-card-loading {
  text-align: center;
}

.loading-text {
  font-size: 0.8rem;
  color: var(--ds-fg-secondary);
  padding: 8px 0;
}
</style>
