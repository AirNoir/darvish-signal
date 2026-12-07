import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import { useAuthStore } from './authStore';
import { accountApi } from '../api/accountApi';
import { trackEvent } from '../lib/analytics';

// Telegram 綁定（frontend-telegram-integration.md）：綁定資訊存在 AccountService 的 user.telegram。
// 流程：按下「綁定」→ 同步開新分頁（iOS Safari 會擋 await 之後的 window.open）→ 取 bind-code →
// 新分頁導到 t.me 連結 → 使用者按 START → 後端 webhook 完成綁定 → 前端每 3 秒輪詢 /api/auth/me。

const POLL_INTERVAL_MS = 3000;
const POLL_TIMEOUT_MS = 10 * 60 * 1000; // 與綁定碼效期一致

export const useTelegramStore = defineStore('telegram', () => {
  const auth = useAuthStore();

  const binding = computed(() => auth.user?.telegram ?? null);
  const isBound = computed(() => binding.value !== null);
  // bind-code 回 503：該環境未啟用 Telegram 綁定 → 隱藏按鈕與所有引導提示
  const disabled = ref(false);
  const isPolling = ref(false);
  const isBusy = ref(false);
  const error = ref<string | null>(null);
  // 彈窗被擋時改顯示可點擊的連結（不做同頁跳轉，避免使用者正在編輯的條件遺失）
  const pendingUrl = ref<string | null>(null);

  let timer: ReturnType<typeof setInterval> | null = null;
  let deadline = 0;

  const stopPolling = () => {
    if (timer) clearInterval(timer);
    timer = null;
    isPolling.value = false;
  };

  const statusOf = (e: unknown) => (e as { status?: number }).status;

  // 重新向 AccountService 取一次 user（含最新綁定狀態）。401 → 交給 authStore 清憑證、開登入。
  const refresh = async () => {
    if (!auth.token) return null;
    try {
      const { user } = await accountApi.fetchMe(auth.token);
      auth.setUser(user);
      return user.telegram ?? null;
    } catch (e) {
      if (statusOf(e) === 401) {
        stopPolling();
        auth.handleUnauthorized('unauthorized');
      }
      return null;
    }
  };

  const startPolling = () => {
    stopPolling();
    isPolling.value = true;
    deadline = Date.now() + POLL_TIMEOUT_MS;
    timer = setInterval(async () => {
      if (Date.now() > deadline) {
        stopPolling();
        pendingUrl.value = null;
        error.value = '綁定連結已逾時，請重新按「綁定 Telegram」取得新連結';
        return;
      }
      const tg = await refresh();
      if (tg) {
        stopPolling();
        pendingUrl.value = null;
        trackEvent('telegram_bind_success');
      }
    }, POLL_INTERVAL_MS);
  };

  // 必須直接在 click handler 內呼叫（同步開窗）
  const startBind = async (source: string) => {
    if (!auth.token || isBusy.value) return;
    error.value = null;
    pendingUrl.value = null;
    const popup = window.open('', '_blank');
    isBusy.value = true;
    try {
      const { url } = await accountApi.createTelegramBindCode(auth.token);
      if (popup) popup.location.href = url;
      else pendingUrl.value = url;
      trackEvent('telegram_bind_start', { source, popup_blocked: popup === null });
      startPolling();
    } catch (e) {
      popup?.close();
      const status = statusOf(e);
      if (status === 401) auth.handleUnauthorized('unauthorized');
      else if (status === 503) disabled.value = true;
      else error.value = '無法取得綁定連結，請稍後再試';
      trackEvent('telegram_bind_error', { source, status: status ?? 'network' });
    } finally {
      isBusy.value = false;
    }
  };

  const cancelBind = () => {
    stopPolling();
    pendingUrl.value = null;
  };

  const unbind = async (source: string): Promise<boolean> => {
    if (!auth.token || isBusy.value) return false;
    error.value = null;
    isBusy.value = true;
    try {
      await accountApi.unbindTelegram(auth.token);
      if (auth.user) auth.setUser({ ...auth.user, telegram: null });
      trackEvent('telegram_unbind', { source });
      return true;
    } catch (e) {
      const status = statusOf(e);
      if (status === 401) auth.handleUnauthorized('unauthorized');
      else if (status === 503) disabled.value = true;
      else error.value = '解除綁定失敗，請稍後再試';
      return false;
    } finally {
      isBusy.value = false;
    }
  };

  // 登出 / 換帳號：停止輪詢並清掉暫存狀態
  watch(() => auth.user?.email ?? null, () => {
    stopPolling();
    pendingUrl.value = null;
    error.value = null;
  });

  return {
    binding,
    isBound,
    disabled,
    isPolling,
    isBusy,
    error,
    pendingUrl,
    refresh,
    startBind,
    cancelBind,
    stopPolling,
    unbind
  };
});
