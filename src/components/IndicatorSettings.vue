<script setup lang="ts">
import { computed, ref } from 'vue';
import type { IndicatorSettings } from '../types';
import { trackEvent } from '../lib/analytics';
import { useStockStore, MARKET_SUPPORTED_SETTING_KEYS, MARKET_ONLY_KEYS } from '../stores/stockStore';

const store = useStockStore();

const props = defineProps<{
  modelValue: IndicatorSettings;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: IndicatorSettings];
  close: [];
}>();

const MAX_INDICATORS = 6;
const warningMessage = ref<string | null>(null);
let warningTimeout: ReturnType<typeof setTimeout> | null = null;

const showWarning = (message: string) => {
  warningMessage.value = message;
  if (warningTimeout) clearTimeout(warningTimeout);
  warningTimeout = setTimeout(() => {
    warningMessage.value = null;
  }, 3000);
};

// setting key → 指標窗格（融資餘額/增減 共用一格、融券同理）
const PANE_OF: Record<string, string> = {
  volume: 'volume', turnoverRate: 'turnoverRate', volumeMA: 'volumeMA',
  foreignNet: 'foreignNet', foreignNetMA: 'foreignNetMA', trustNet: 'trustNet',
  foreignHoldingPct: 'foreignHoldingPct', instiHoldingPct: 'instiHoldingPct',
  majorRetailHolding: 'majorRetailHolding',
  marginBalance: 'margin', marginChange: 'margin',
  shortBalance: 'short', shortChange: 'short',
  shortMarginRatio: 'shortMarginRatio',
  marginMaintRatio: 'marginMaintRatio',
  rsi: 'rsi', macd: 'macd', bollinger: 'bollinger', kd: 'kd',
  futuresOi: 'futuresOi', twVix: 'twVix', dayTradePct: 'dayTradePct',
};

// 某個指標在目前模式下是否計入上限：只計目前模式可見的指標，
// 避免被隱藏但仍開啟的指標（如大盤下的投信、個股下的 VIX）佔掉額度
const isCountable = (key: string): boolean =>
  store.isMarketView ? MARKET_SUPPORTED_SETTING_KEYS.has(key) : !MARKET_ONLY_KEYS.has(key);

// 目前已開啟且可見的指標所佔的「窗格」集合
const enabledPanes = computed(() => {
  const v = props.modelValue;
  const panes = new Set<string>();
  for (const key of Object.keys(PANE_OF)) {
    if (v[key as keyof IndicatorSettings] && isCountable(key)) panes.add(PANE_OF[key]!);
  }
  return panes;
});

// 計算目前啟用的指標數量（以圖表/窗格為單位）
const enabledChartCount = computed(() => enabledPanes.value.size);

// 計算開啟某個指標後會新增多少圖表（窗格已存在則為 0）
const getChartDelta = (key: string): number => {
  const pane = PANE_OF[key];
  if (!pane) return 1;
  return enabledPanes.value.has(pane) ? 0 : 1;
};

// 檢查某個指標是否可以被開啟
const canEnableIndicator = (key: string): boolean => {
  const isCurrentlyOn = props.modelValue[key as keyof IndicatorSettings];
  if (isCurrentlyOn) return true; // 已開啟的可以關閉
  const delta = getChartDelta(key);
  return enabledChartCount.value + delta <= MAX_INDICATORS;
};

const indicatorGroups = [
  {
    id: 'priceVolume',
    title: '價量指標',
    items: [
      { key: 'volume', label: '成交量', description: '每日成交量柱狀圖' },
      { key: 'turnoverRate', label: '週轉率', description: '成交量/流通股數' },
      { key: 'volumeMA', label: '成交均量', description: '5/10/20日成交量均線' },
    ]
  },
  {
    id: 'institutional',
    title: '法人買賣',
    items: [
      { key: 'foreignNet', label: '外資買賣超', description: '外資買賣超張數' },
      { key: 'foreignNetMA', label: '外資買超均線', description: '外資買超 5/10/15/30 日均線' },
      { key: 'trustNet', label: '投信買賣超', description: '投信買賣超張數' },
      { key: 'majorRetailHolding', label: '大戶散戶持股', description: '大戶與散戶持股比例 (%)' },
      // 等後端 /api/daily/stock/{symbol} 補上 foreign_holding_pct / insti_holding_pct 後解除註解：
      // { key: 'foreignHoldingPct', label: '外資持股占比', description: '外資持股占發行股數比例 (%)' },
      // { key: 'instiHoldingPct', label: '三大法人持股占比', description: '三大法人合計持股比例 (%)' },
    ]
  },
  {
    id: 'margin',
    title: '融資融券',
    items: [
      { key: 'marginBalance', label: '融資餘額', description: '融資餘額張數' },
      { key: 'marginChange', label: '融資增減', description: '融資增減張數' },
      { key: 'shortBalance', label: '融券餘額', description: '融券餘額張數' },
      { key: 'shortChange', label: '融券增減', description: '融券增減張數' },
      { key: 'shortMarginRatio', label: '券資比', description: '融券餘額/融資餘額' },
      { key: 'marginMaintRatio', label: '融資維持率', description: '個股整體融資維持率 (%)' },
    ]
  },
  {
    id: 'technical',
    title: '技術指標',
    items: [
      { key: 'rsi', label: 'RSI', description: '相對強弱指標 (9/14日)' },
      { key: 'macd', label: 'MACD', description: 'MACD 指標 (DIF/DEA/柱狀)' },
      { key: 'bollinger', label: '布林通道', description: '布林帶 %B 指標' },
      { key: 'kd', label: 'KD', description: 'KD 隨機指標' },
    ]
  },
  {
    id: 'marketSentiment',
    title: '期貨與市場情緒',
    items: [
      { key: 'futuresOi', label: '期貨未平倉', description: '台指期外資 / 三大法人未平倉淨口數' },
      { key: 'twVix', label: '台指 VIX', description: '台指選擇權波動率指數' },
      { key: 'dayTradePct', label: '當沖比例', description: '當沖賣出金額佔比 (%)' },
    ]
  },
];

// 大盤模式只顯示有資料的指標；個股隱藏大盤專屬指標
const visibleGroups = computed(() =>
  indicatorGroups
    .map(g => ({ ...g, items: g.items.filter(i => isCountable(i.key)) }))
    .filter(g => g.items.length > 0)
);

// Get all indicator keys (大盤模式只計入可顯示的，全開/全關才不會誤觸隱藏指標)
const allKeys = computed(() => visibleGroups.value.flatMap(g => g.items.map(i => i.key)));

// Check if all indicators are on
const isAllOn = computed(() => {
  return allKeys.value.every(key => props.modelValue[key as keyof IndicatorSettings]);
});

// Check if all indicators are off
const isAllOff = computed(() => {
  return allKeys.value.every(key => !props.modelValue[key as keyof IndicatorSettings]);
});

// Check group state: 'all' | 'none' | 'partial'
const getGroupState = (group: typeof indicatorGroups[0]) => {
  const keys = group.items.map(i => i.key);
  const onCount = keys.filter(key => props.modelValue[key as keyof IndicatorSettings]).length;
  if (onCount === keys.length) return 'all';
  if (onCount === 0) return 'none';
  return 'partial';
};

// Toggle single indicator
const toggleIndicator = (key: string) => {
  const currentValue = props.modelValue[key as keyof IndicatorSettings];
  const newState = !currentValue;

  // 檢查是否會超過限制
  if (newState && !canEnableIndicator(key)) {
    showWarning(`最多只能同時觀看 ${MAX_INDICATORS} 個指標`);
    return;
  }

  trackEvent('indicator_toggle', { indicator: key, enabled: newState });

  emit('update:modelValue', {
    ...props.modelValue,
    [key]: newState
  });
};

// Toggle all indicators
const toggleAll = (on: boolean) => {
  if (on) {
    // 開啟全部時提示限制
    showWarning(`最多只能同時觀看 ${MAX_INDICATORS} 個指標，將只開啟前 ${MAX_INDICATORS} 個`);
  }
  const newValue = { ...props.modelValue };
  for (const key of allKeys.value) {
    (newValue as Record<string, boolean>)[key] = on;
  }
  emit('update:modelValue', newValue as IndicatorSettings);
};

// Toggle group
const toggleGroup = (group: typeof indicatorGroups[0]) => {
  const state = getGroupState(group);
  const targetState = state === 'all' ? false : true; // If all on, turn off; otherwise turn on

  // 如果要開啟，計算會新增多少圖表
  if (targetState) {
    let addCount = 0;
    for (const item of group.items) {
      if (!props.modelValue[item.key as keyof IndicatorSettings]) {
        addCount += getChartDelta(item.key);
      }
    }
    if (enabledChartCount.value + addCount > MAX_INDICATORS) {
      showWarning(`最多只能同時觀看 ${MAX_INDICATORS} 個指標`);
      return;
    }
  }

  const newValue = { ...props.modelValue };
  for (const item of group.items) {
    (newValue as Record<string, boolean>)[item.key] = targetState;
  }
  emit('update:modelValue', newValue as IndicatorSettings);
};
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-scrim" @click.self="emit('close')">
    <div class="bg-surface border border-line rounded-lg w-96 max-h-[85vh] overflow-hidden">
      <!-- Header -->
      <div class="flex items-center justify-between px-4 py-3 border-b border-line">
        <div class="flex items-center gap-3">
          <h3 class="text-fg-strong font-medium">指標設定</h3>
          <span class="text-fg-subtle text-xs">({{ enabledChartCount }}/{{ MAX_INDICATORS }})</span>
          <!-- Global Toggle -->
          <div
            @click="toggleAll(!isAllOn)"
            class="flex items-center gap-1.5 cursor-pointer"
          >
            <span class="text-fg-muted text-xs">{{ isAllOn ? '全開' : isAllOff ? '全關' : '部分' }}</span>
            <div
              :class="[
                'w-8 h-5 rounded-full transition-colors relative',
                isAllOn ? 'bg-accent' : !isAllOff ? 'bg-accent/50' : 'bg-line-strong'
              ]"
            >
              <div
                :class="[
                  'absolute top-0.5 w-4 h-4 bg-fg-on-accent rounded-full transition-transform',
                  isAllOn ? 'translate-x-3.5' : !isAllOff ? 'translate-x-1.5' : 'translate-x-0.5'
                ]"
              />
            </div>
          </div>
        </div>
        <button @click="emit('close')" class="text-fg-muted hover:text-fg-strong transition-colors">
          <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <!-- Warning Message -->
      <div
        v-if="warningMessage"
        class="mx-4 mt-3 p-2 bg-warning/20 border border-warning/50 rounded-lg text-warning-fg text-xs flex items-center gap-2"
      >
        <svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
        </svg>
        {{ warningMessage }}
      </div>

      <!-- Indicator List -->
      <div class="p-4 space-y-4 overflow-y-auto max-h-[65vh]">
        <div v-for="group in visibleGroups" :key="group.id">
          <!-- Group Header with Toggle -->
          <div
            class="flex items-center justify-between mb-2 cursor-pointer group"
            @click="toggleGroup(group)"
          >
            <h4 class="text-fg-muted text-xs font-medium uppercase tracking-wider group-hover:text-fg-strong transition-colors">
              {{ group.title }}
            </h4>
            <div
              :class="[
                'w-8 h-5 rounded-full transition-colors relative flex-shrink-0',
                getGroupState(group) === 'all' ? 'bg-accent' : getGroupState(group) === 'partial' ? 'bg-accent/50' : 'bg-line-strong'
              ]"
            >
              <div
                :class="[
                  'absolute top-0.5 w-4 h-4 bg-fg-on-accent rounded-full transition-transform',
                  getGroupState(group) === 'all' ? 'translate-x-3.5' : getGroupState(group) === 'partial' ? 'translate-x-1.5' : 'translate-x-0.5'
                ]"
              />
            </div>
          </div>
          <!-- Group Items -->
          <div class="space-y-2">
            <div
              v-for="indicator in group.items"
              :key="indicator.key"
              :class="[
                'flex items-center justify-between p-3 rounded-lg transition-colors',
                canEnableIndicator(indicator.key)
                  ? 'bg-raised hover:bg-hover cursor-pointer'
                  : 'bg-raised cursor-not-allowed opacity-50'
              ]"
              @click="toggleIndicator(indicator.key)"
            >
              <div>
                <div :class="canEnableIndicator(indicator.key) ? 'text-fg-strong' : 'text-fg-subtle'" class="text-sm font-medium">{{ indicator.label }}</div>
                <div class="text-fg-subtle text-xs mt-0.5">{{ indicator.description }}</div>
              </div>
              <div
                :class="[
                  'w-10 h-6 rounded-full transition-colors relative flex-shrink-0',
                  modelValue[indicator.key as keyof typeof modelValue]
                    ? 'bg-accent'
                    : canEnableIndicator(indicator.key)
                      ? 'bg-line-strong'
                      : 'bg-line'
                ]"
              >
                <div
                  :class="[
                    'absolute top-1 w-4 h-4 rounded-full transition-transform',
                    modelValue[indicator.key as keyof typeof modelValue] ? 'translate-x-5' : 'translate-x-1',
                    canEnableIndicator(indicator.key) ? 'bg-fg-on-accent' : 'bg-fg-subtle'
                  ]"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Footer -->
      <div class="px-4 py-3 border-t border-line">
        <button
          @click="emit('close')"
          class="w-full px-4 py-2 bg-accent hover:bg-accent-hover text-fg-on-accent text-sm rounded-lg transition-colors"
        >
          完成
        </button>
      </div>
    </div>
  </div>
</template>
