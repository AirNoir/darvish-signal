<script setup lang="ts">
// 自訂訊號設定（每檔股票一份）：多方 / 空方兩組條件（各自 AND、各自產生標記）＋啟用開關。
// 設定存在後端（/api/custom-signals），按「儲存」才送出；圖上標記與 Telegram 通知用同一份設定。
// 啟用且在會員上限內時，K 線上的達比 B/S 標記會隱藏，改畫自訂 多（紅）/ 空（綠）標記。
import { reactive, ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { useCustomSignalStore, COND_META, type CondKind, type CondSide, type CustomCondition } from '../stores/customSignalStore';
import { useTelegramStore } from '../stores/telegramStore';
import { useStockStore } from '../stores/stockStore';
import { trackEvent } from '../lib/analytics';

const emit = defineEmits<{ close: [] }>();
const signal = useCustomSignalStore();
const telegram = useTelegramStore();
const stock = useStockStore();

const KIND_OPTIONS = Object.entries(COND_META).map(([kind, meta]) => ({ kind: kind as CondKind, label: meta.label }));

const SIDES: { key: CondSide; label: string; markClass: string; mark: string }[] = [
  { key: 'long', label: '多方條件', markClass: 'text-market-up', mark: '多' },
  { key: 'short', label: '空方條件', markClass: 'text-market-down', mark: '空' },
];

const newKind = reactive<Record<CondSide, CondKind>>({ long: 'vol_ma', short: 'vol_ma' });
const activeSide = ref<CondSide>('long');
const setSide = (k: CondSide) => { activeSide.value = k; };
// 只渲染目前分頁那一側（另一側完全不進 DOM，避免殘影）
const activeMeta = computed(() => SIDES.find((x) => x.key === activeSide.value)!);
const draft = computed(() => signal.draft);
const activeConds = computed<CustomCondition[]>(() => draft.value?.conditions.filter((c) => c.side === activeSide.value) ?? []);
const bySideCount = (side: CondSide) => signal.sideCount(side);

// 其他已設定的股票（點了切換主圖）
const otherItems = computed(() => signal.items.filter((i) => i.symbol !== signal.currentSymbol));

// 儲存 / 刪除結果訊息
const message = ref<{ kind: 'error' | 'success'; text: string } | null>(null);
// 儲存成功且未綁定 Telegram → 顯示「立即綁定 / 稍後」引導（§7.2）
const showBindNudge = ref(false);
let messageTimer: ReturnType<typeof setTimeout> | null = null;
const flash = (kind: 'error' | 'success', text: string, autoHide = kind === 'success') => {
  if (messageTimer) clearTimeout(messageTimer);
  message.value = { kind, text };
  if (autoHide) messageTimer = setTimeout(() => { message.value = null; }, 4000);
};

const addCondition = (side: CondSide) => {
  signal.addCondition(newKind[side], side);
  trackEvent('custom_signal_add_condition', { kind: newKind[side], side });
};

const toggleEnabled = () => {
  if (!draft.value) return;
  draft.value.enabled = !draft.value.enabled;
  trackEvent('custom_signal_toggle', { enabled: String(draft.value.enabled), condition_count: draft.value.conditions.length });
};

const canSave = computed(() =>
  !!draft.value && signal.isDirty && !signal.isSaving && !signal.isDeleting && signal.canAddStock && !stock.isMarketView
);

const save = async () => {
  if (!draft.value) return;
  showBindNudge.value = false;
  const wasEnabled = draft.value.enabled;
  const result = await signal.save();
  if (!result.ok) {
    if (result.message) flash('error', result.message, false);
    return;
  }
  if (wasEnabled && !telegram.isBound && !telegram.disabled) {
    message.value = null;
    showBindNudge.value = true;
  } else {
    flash('success', signal.isOverLimit ? '設定已儲存，但超過會員上限，未生效' : '設定已儲存');
  }
};

const removeSetting = async () => {
  if (!window.confirm(`確定要刪除 ${signal.currentSymbol} 的自訂訊號設定？`)) return;
  showBindNudge.value = false;
  const result = await signal.remove();
  if (result.ok) flash('success', '已刪除這檔的自訂訊號設定');
  else if (result.message) flash('error', result.message, false);
};

const bindNow = (source: string) => {
  showBindNudge.value = false;
  void telegram.startBind(source);
};

const close = () => {
  if (signal.isDirty && !window.confirm('有尚未儲存的變更，確定要關閉嗎？')) return;
  emit('close');
};

const switchStock = (symbol: string) => {
  if (signal.isDirty && !window.confirm('有尚未儲存的變更，切換股票會捨棄這些變更，確定？')) return;
  void stock.fetchStockData(symbol);
};

// 進入設定頁：建立草稿、重新向 AccountService 確認綁定狀態（封鎖 bot 會被後端即時解綁，登入時的快取可能過時）
onMounted(() => {
  if (!signal.loaded && !signal.isLoading) void signal.load();
  signal.beginEdit();
  void telegram.refresh();
});
// 切換股票 / 後端資料載完 → 以該股已存設定重建草稿
watch(() => [signal.currentSymbol, signal.loaded] as const, () => {
  signal.beginEdit();
  message.value = null;
  showBindNudge.value = false;
});
// 綁定完成 → 引導自動消失
watch(() => telegram.isBound, (bound) => { if (bound) showBindNudge.value = false; });

onUnmounted(() => {
  if (messageTimer) clearTimeout(messageTimer);
  signal.discardEdit();
  telegram.stopPolling();
});
</script>

<template>
  <Teleport to="body">
    <div class="fixed inset-0 z-[100] flex items-end sm:items-center justify-center sm:p-4">
      <div class="absolute inset-0 bg-scrim backdrop-blur-sm" @click="close"></div>

      <div class="relative w-full sm:max-w-2xl max-h-[92vh] sm:max-h-[88vh] bg-surface border border-line rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col">
        <!-- Header -->
        <div class="flex items-center justify-between px-5 pt-4 pb-3 border-b border-line-subtle">
          <div class="min-w-0">
            <h2 class="text-fg-strong text-base font-bold flex items-center gap-2 flex-wrap">
              自訂訊號
              <span v-if="!stock.isMarketView" class="text-sm font-semibold">
                <span class="text-accent">{{ signal.currentSymbol }}</span>
                <span v-if="stock.stockName" class="text-series-gold ml-1">{{ stock.stockName }}</span>
              </span>
            </h2>
            <p class="text-xs text-fg-muted mt-0.5">
              多方 / 空方各自全部成立 → 標記 <span class="text-market-up">多</span> / <span class="text-market-down">空</span> 並發 Telegram 通知；啟用時隱藏達比 B/S
            </p>
          </div>
          <button @click="close" class="p-1 text-fg-muted hover:text-fg-strong transition-colors shrink-0" aria-label="關閉">
            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <!-- 大盤不支援 -->
        <div v-if="stock.isMarketView" class="px-5 py-8 text-center text-sm text-fg-muted">
          大盤沒有個股籌碼與指標資料，請先切換到個股再設定自訂訊號
        </div>

        <template v-else>
          <!-- Telegram 綁定狀態（§7.2：常駐提示，綁定完成才消失；該環境未啟用時整段隱藏） -->
          <div v-if="!telegram.disabled" class="px-5 pt-3">
            <div
              v-if="!telegram.isBound"
              class="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2.5 text-xs"
            >
              <div class="flex items-center gap-2 flex-wrap">
                <span class="text-warning-fg font-medium">尚未綁定 Telegram，條件成立時不會收到通知</span>
                <template v-if="telegram.isPolling">
                  <span class="text-fg-muted ml-auto flex items-center gap-1.5">
                    <span class="inline-block w-3 h-3 rounded-full border-2 border-accent border-t-transparent animate-spin"></span>
                    等待你在 Telegram 按下 START…
                  </span>
                  <button @click="telegram.cancelBind()" class="text-fg-muted hover:text-fg-strong underline">取消</button>
                </template>
                <button
                  v-else
                  @click="bindNow('custom_signal_banner')"
                  :disabled="telegram.isBusy"
                  class="ml-auto px-3 py-1 rounded-lg bg-accent hover:bg-accent-hover text-fg-on-accent font-medium transition-colors disabled:opacity-50"
                >綁定 Telegram</button>
              </div>
              <p v-if="telegram.pendingUrl" class="mt-1.5 text-fg-muted">
                瀏覽器擋住了新視窗，
                <a :href="telegram.pendingUrl" target="_blank" rel="noopener" class="text-accent underline">點此開啟 Telegram</a>
                後按 START 完成綁定。
              </p>
              <p v-if="telegram.error" class="mt-1.5 text-danger-fg">{{ telegram.error }}</p>
            </div>
            <p v-else class="text-xs text-fg-muted flex items-center gap-1.5">
              <span class="inline-block w-1.5 h-1.5 rounded-full bg-success"></span>
              通知會發到 Telegram <span class="text-fg font-medium">{{ telegram.binding?.username }}</span>
            </p>
          </div>

          <!-- 載入狀態 / 上限 / 其他已設定股票 -->
          <div class="px-5 pt-3 text-xs">
            <p v-if="signal.isLoading && !signal.loaded" class="text-fg-muted">載入設定中…</p>
            <p v-else-if="signal.loadError" class="text-danger-fg">
              {{ signal.loadError }}
              <button @click="signal.load()" class="underline ml-1">重試</button>
            </p>
            <template v-else-if="signal.loaded">
              <div class="flex items-center gap-x-2 gap-y-1 flex-wrap text-fg-muted">
                <span>已設定 <span class="text-fg font-medium">{{ signal.items.length }}</span> / {{ signal.maxStocks }} 檔</span>
                <template v-if="otherItems.length > 0">
                  <span class="text-fg-subtle">・其他：</span>
                  <button
                    v-for="it in otherItems"
                    :key="it.symbol"
                    @click="switchStock(it.symbol)"
                    :title="it.active ? (it.enabled ? '啟用中' : '已關閉') : '超過會員上限，未生效'"
                    :class="[
                      'px-1.5 py-0.5 rounded border transition-colors',
                      it.enabled && it.active ? 'border-accent/40 text-accent hover:bg-accent/10' : 'border-line-subtle text-fg-subtle hover:text-fg'
                    ]"
                  >{{ it.symbol }}<span v-if="it.name" class="ml-0.5">{{ it.name }}</span></button>
                </template>
              </div>
              <p v-if="signal.isOverLimit" class="mt-1.5 text-warning-fg">
                這檔超過會員上限（{{ signal.maxStocks }} 檔），未生效：不畫標記、不通知。刪除其他股票的設定後會依序遞補。
              </p>
              <p v-else-if="!signal.canAddStock" class="mt-1.5 text-warning-fg">
                已達 {{ signal.maxStocks }} 檔上限，要為這檔設定請先刪除其他股票的設定。
              </p>
            </template>
          </div>

          <!-- 啟用開關 -->
          <div v-if="draft" class="flex items-center justify-between px-5 py-3 border-b border-line-subtle">
            <div>
              <p class="text-sm text-fg">啟用自訂訊號</p>
              <p class="text-xs text-fg-subtle mt-0.5">
                <template v-if="draft.conditions.length > 0">
                  預覽：載入範圍內命中 <span class="text-market-up">多 {{ signal.draftMatchCount.long }} 天</span>
                  ・<span class="text-market-down">空 {{ signal.draftMatchCount.short }} 天</span>
                  <span v-if="signal.isDirty" class="text-warning-fg">（尚未儲存）</span>
                </template>
                <template v-else>關閉時顯示原本的達比 B/S 訊號</template>
              </p>
            </div>
            <button
              @click="toggleEnabled"
              :disabled="draft.conditions.length === 0"
              :aria-pressed="draft.enabled"
              :class="[
                'relative w-11 h-6 rounded-full transition-colors shrink-0 disabled:opacity-40 disabled:cursor-not-allowed',
                draft.enabled ? 'bg-accent' : 'bg-control'
              ]"
              aria-label="啟用自訂訊號"
            >
              <span
                :class="[
                  'absolute top-0.5 w-5 h-5 rounded-full bg-media transition-all',
                  draft.enabled ? 'left-[22px]' : 'left-0.5'
                ]"
              ></span>
            </button>
          </div>

          <!-- 多方 / 空方 tab 切換 -->
          <div v-if="draft" class="flex items-center gap-1 px-5 pt-3">
            <button
              v-for="side in SIDES"
              :key="side.key"
              @click="setSide(side.key)"
              :aria-pressed="activeSide === side.key"
              :class="[
                'px-4 py-1.5 rounded-t-lg text-sm font-bold transition-colors border-b-2',
                activeSide === side.key
                  ? [side.markClass, 'bg-raised', side.key === 'long' ? 'border-market-up' : 'border-market-down']
                  : 'text-fg-muted border-transparent hover:text-fg hover:bg-hover'
              ]"
            >
              {{ side.label }}
              <span class="text-xs font-normal opacity-70">
                {{ bySideCount(side.key) }}<template v-if="signal.maxConditionsPerSide > 0">/{{ signal.maxConditionsPerSide }}</template>
              </span>
            </button>
          </div>

          <div v-if="draft" class="flex-1 overflow-y-auto px-5 py-3 min-h-[160px]" :key="activeSide">
            <div class="flex items-center gap-2 mb-2">
              <span :class="['text-sm font-bold', activeMeta.markClass]">{{ activeMeta.label }}</span>
              <span class="text-xs text-fg-subtle">全部成立，當日才標記「{{ activeMeta.mark }}」；兩邊互不影響</span>
            </div>

            <p v-if="activeConds.length === 0" class="text-xs text-fg-subtle rounded-xl border border-dashed border-line-subtle px-3 py-3 mb-2">
              尚無{{ activeMeta.label }}，不會產生「{{ activeMeta.mark }}」標記
            </p>

            <div
              v-for="c in activeConds"
              :key="c.id"
              class="rounded-xl border border-line-subtle bg-raised px-3 py-2.5 mb-2"
            >
              <div class="flex items-center gap-2 flex-wrap text-sm text-fg">
                <!-- 成交量 vs 均量 -->
                <template v-if="c.kind === 'vol_ma'">
                  <span>今日成交量</span>
                  <select v-model="c.op" class="csel"><option value="gt">＞</option><option value="lt">＜</option></select>
                  <select v-model.number="c.period" class="csel">
                    <option v-for="p in COND_META.vol_ma.periods" :key="p" :value="p">{{ p }} 日均量</option>
                  </select>
                  <span>×</span>
                  <input v-model.number="c.value" type="number" :step="COND_META.vol_ma.step" class="cinput" />
                  <span class="text-fg-muted">倍</span>
                </template>

                <!-- 外資/投信日均買賣超 -->
                <template v-else-if="c.kind === 'insti_avg'">
                  <select v-model="c.entity" class="csel"><option value="foreign">外資</option><option value="trust">投信</option></select>
                  <select v-model.number="c.period" class="csel">
                    <option v-for="p in COND_META.insti_avg.periods" :key="p" :value="p">{{ p }} 日均</option>
                  </select>
                  <span>買賣超</span>
                  <select v-model="c.op" class="csel"><option value="gt">＞</option><option value="lt">＜</option></select>
                  <input v-model.number="c.value" type="number" class="cinput" />
                  <span class="text-fg-muted">張（賣超用負值）</span>
                </template>

                <!-- RSI -->
                <template v-else-if="c.kind === 'rsi'">
                  <span>RSI</span>
                  <select v-model.number="c.period" class="csel"><option :value="9">9</option><option :value="14">14</option></select>
                  <select v-model="c.op" class="csel"><option value="gt">＞</option><option value="lt">＜</option></select>
                  <input v-model.number="c.value" type="number" step="1" class="cinput" />
                </template>

                <!-- KD 交叉 -->
                <template v-else-if="c.kind === 'kd_cross'">
                  <span>KD</span>
                  <select v-model="c.cross" class="csel">
                    <option value="golden">黃金交叉（K 上穿 D）</option>
                    <option value="death">死亡交叉（K 下穿 D）</option>
                  </select>
                </template>

                <!-- 收盤價 vs 均線 -->
                <template v-else-if="c.kind === 'price_ma'">
                  <span>收盤價在</span>
                  <select v-model.number="c.period" class="csel">
                    <option v-for="p in COND_META.price_ma.periods" :key="p" :value="p">{{ p }} 日均線</option>
                  </select>
                  <select v-model="c.op" class="csel"><option value="gt">之上</option><option value="lt">之下</option></select>
                </template>

                <!-- 其餘：單值比較 -->
                <template v-else>
                  <span>{{ COND_META[c.kind].label }}</span>
                  <select v-model="c.op" class="csel"><option value="gt">＞</option><option value="lt">＜</option></select>
                  <input v-model.number="c.value" type="number" :step="COND_META[c.kind].step ?? 1" class="cinput" />
                  <span v-if="COND_META[c.kind].unit" class="text-fg-muted">{{ COND_META[c.kind].unit }}</span>
                </template>

                <button
                  @click="signal.removeCondition(c.id)"
                  class="ml-auto p-1 text-fg-subtle hover:text-danger-fg transition-colors shrink-0"
                  aria-label="刪除條件"
                >
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
              <p class="text-xs text-fg-subtle mt-1.5">{{ signal.latestValues[c.id] ?? '' }}</p>
            </div>

            <!-- 該側新增 -->
            <div class="flex items-center gap-2 mt-1">
              <select v-model="newKind[activeSide]" class="csel flex-1 sm:flex-none">
                <option v-for="o in KIND_OPTIONS" :key="o.kind" :value="o.kind">{{ o.label }}</option>
              </select>
              <button
                @click="addCondition(activeSide)"
                :disabled="!signal.canAddCondition(activeSide)"
                :title="signal.canAddCondition(activeSide) ? '' : `每方最多 ${signal.maxConditionsPerSide} 個條件`"
                :class="['px-3 py-1.5 rounded-lg text-sm font-medium transition-colors shrink-0 text-fg-on-accent disabled:opacity-40 disabled:cursor-not-allowed', activeSide === 'long' ? 'bg-market-up' : 'bg-market-down']"
              >
                ＋ 加入{{ activeMeta.label }}
              </button>
            </div>
          </div>

          <!-- 說明 + 訊息 + 操作 -->
          <div class="px-5 py-3 border-t border-line-subtle flex flex-col gap-2">
            <p class="text-xs text-fg-subtle leading-relaxed">
              單位：量/均量為倍數、券資比為 %、%b 為指標原值；外資/投信與融資券以「張」輸入。相等時不成立（嚴格 ＞ / ＜）。
              注意：融資券資料隔天會以正式版覆寫，當天的通知與事後圖上標記可能不同；修改條件後，圖上歷史標記會用新條件重算，與過去發過的通知對不上。
            </p>

            <!-- 儲存成功 + 未綁定 Telegram 引導 -->
            <div v-if="showBindNudge" class="rounded-xl border border-success/40 bg-success/10 px-3 py-2.5 text-xs flex items-center gap-2 flex-wrap">
              <span class="text-success-fg font-medium">設定已儲存。綁定 Telegram 才會收到通知</span>
              <div class="ml-auto flex items-center gap-2">
                <button @click="bindNow('custom_signal_saved')" class="px-3 py-1 rounded-lg bg-accent hover:bg-accent-hover text-fg-on-accent font-medium transition-colors">立即綁定</button>
                <button @click="showBindNudge = false" class="px-2 py-1 text-fg-muted hover:text-fg-strong transition-colors">稍後</button>
              </div>
            </div>
            <p
              v-else-if="message"
              :class="['text-xs', message.kind === 'error' ? 'text-danger-fg' : 'text-success-fg']"
              role="status"
            >{{ message.text }}</p>

            <div class="flex items-center gap-2">
              <button
                v-if="signal.saved"
                @click="removeSetting"
                :disabled="signal.isDeleting || signal.isSaving"
                class="px-3 py-1.5 rounded-lg text-sm text-fg-secondary hover:text-danger-fg hover:bg-hover transition-colors disabled:opacity-40"
              >{{ signal.isDeleting ? '刪除中…' : '刪除這檔設定' }}</button>
              <span v-if="signal.saved?.updated_time" class="text-[11px] text-fg-subtle hidden sm:inline">
                上次儲存 {{ new Date(signal.saved.updated_time).toLocaleString('zh-TW', { hour12: false }) }}
              </span>
              <button
                @click="save"
                :disabled="!canSave"
                class="ml-auto px-4 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-fg-on-accent text-sm font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >{{ signal.isSaving ? '儲存中…' : signal.isDirty ? '儲存設定' : '已儲存' }}</button>
            </div>
          </div>
        </template>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.csel {
  background: var(--ds-bg-control);
  border: 1px solid var(--ds-border);
  border-radius: 8px;
  color: var(--ds-fg);
  font-size: 13px;
  padding: 4px 8px;
}
.cinput {
  background: var(--ds-bg-control);
  border: 1px solid var(--ds-border);
  border-radius: 8px;
  color: var(--ds-fg);
  font-size: 13px;
  padding: 4px 8px;
  width: 6.5rem;
}
.cinput:focus, .csel:focus {
  outline: none;
  border-color: var(--ds-accent);
}
</style>
