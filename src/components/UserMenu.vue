<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/authStore';
import { useTelegramStore } from '../stores/telegramStore';
import { CUSTOM_SIGNAL_FEATURE } from '../stores/customSignalStore';
import { isOgMember } from '../lib/badges';
import FoundingBadge from './FoundingBadge.vue';

const auth = useAuthStore();
const telegram = useTelegramStore();
const router = useRouter();
const isFounder = computed(() => isOgMember(auth.user));
const menuOpen = ref(false);
const rootRef = ref<HTMLDivElement | null>(null);

const goWatchlist = () => {
  menuOpen.value = false;
  router.push('/watchlist');
};

const handleSignOut = () => {
  menuOpen.value = false;
  auth.signOut();
};

const handleClickOutside = (e: MouseEvent) => {
  if (rootRef.value && !rootRef.value.contains(e.target as Node)) {
    menuOpen.value = false;
  }
};

onMounted(() => document.addEventListener('mousedown', handleClickOutside));
onUnmounted(() => {
  document.removeEventListener('mousedown', handleClickOutside);
  telegram.stopPolling(); // 元件卸載時停止綁定輪詢（文件 §3.3）
});
</script>

<template>
  <div ref="rootRef" class="relative">
    <!-- 未登入：登入按鈕 -->
    <button
      v-if="!auth.isLoggedIn"
      @click="auth.openLogin('header')"
      class="px-3 py-1.5 rounded-lg border border-line text-sm font-medium text-fg hover:text-fg-strong hover:border-line-strong transition-colors"
    >
      登入
    </button>

    <!-- 已登入：頭像 + 下拉選單 -->
    <template v-else>
      <button
        @click="menuOpen = !menuOpen"
        class="relative flex items-center gap-1.5 rounded-full hover:ring-2 hover:ring-accent/50 transition-shadow"
        aria-label="使用者選單"
      >
        <img
          v-if="auth.user?.picture"
          :src="auth.user.picture"
          :alt="auth.user?.name ?? '使用者'"
          referrerpolicy="no-referrer"
          class="w-8 h-8 rounded-full border"
          :class="isFounder ? 'border-brand-gold' : 'border-line'"
        />
        <span
          v-else
          class="w-8 h-8 rounded-full bg-accent text-fg-strong text-sm font-bold flex items-center justify-center"
          :class="isFounder ? 'ring-1 ring-brand-gold' : ''"
        >
          {{ (auth.user?.name ?? auth.user?.email ?? '?').charAt(0).toUpperCase() }}
        </span>
        <!-- 創始會員：頭像右下角常駐小徽章，不用點開選單就看得到 -->
        <span
          v-if="isFounder"
          data-founder-avatar-icon
          class="absolute -bottom-0.5 -right-1 w-4 h-4 rounded-full bg-surface flex items-center justify-center"
          title="創始會員"
        >
          <img src="/badges/founder/icon/founder-icon.svg" alt="" class="w-3.5 h-3.5" draggable="false" />
        </span>
      </button>

      <div
        v-if="menuOpen"
        class="absolute right-0 top-full mt-2 w-56 bg-surface border border-line rounded-xl shadow-2xl overflow-hidden z-50"
      >
        <div class="px-4 py-3 border-b border-line-subtle">
          <!-- 名字旁放官方 tag（含「創始會員」文字）；名字太長就讓 tag 換到下一行 -->
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span class="text-fg-strong text-sm font-medium truncate max-w-full">{{ auth.user?.name ?? '使用者' }}</span>
            <FoundingBadge v-if="isFounder" show-label class="shrink-0" />
          </div>
          <p class="text-fg-muted text-xs truncate mt-0.5">{{ auth.user?.email }}</p>
        </div>
        <button
          @click="goWatchlist"
          class="w-full text-left px-4 py-2.5 text-sm text-fg hover:bg-hover hover:text-fg-strong transition-colors flex items-center gap-2"
        >
          <svg class="w-4 h-4 text-series-gold" fill="currentColor" viewBox="0 0 24 24">
            <path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/>
          </svg>
          我的最愛
        </button>

        <!-- Telegram 通知綁定（自訂訊號成立時由 bot 私訊；自訂訊號功能關閉或該環境未啟用時隱藏） -->
        <div v-if="CUSTOM_SIGNAL_FEATURE && !telegram.disabled" class="px-4 py-2.5 border-t border-line-subtle">
          <div class="flex items-center justify-between gap-2">
            <div class="min-w-0 flex items-center gap-2">
              <svg class="w-4 h-4 shrink-0 text-series-cyan" fill="currentColor" viewBox="0 0 24 24">
                <path d="M9.04 15.9l-.37 5.2c.53 0 .76-.23 1.04-.5l2.5-2.4 5.18 3.8c.95.52 1.63.25 1.88-.88l3.4-15.95c.31-1.4-.5-1.95-1.43-1.6L1.9 11.28c-1.36.53-1.34 1.29-.23 1.63l5.1 1.6L18.6 7.07c.56-.37 1.07-.17.65.2L9.04 15.9z"/>
              </svg>
              <div class="min-w-0">
                <p class="text-[11px] text-fg-muted leading-tight">Telegram 通知</p>
                <p class="text-sm text-fg truncate leading-tight">
                  {{ telegram.isBound ? telegram.binding?.username : telegram.isPolling ? '等待按下 START…' : '未綁定' }}
                </p>
              </div>
            </div>
            <button
              v-if="telegram.isBound"
              @click="telegram.unbind('user_menu')"
              :disabled="telegram.isBusy"
              class="shrink-0 text-xs text-fg-muted hover:text-danger-fg transition-colors disabled:opacity-50"
            >解除綁定</button>
            <button
              v-else-if="telegram.isPolling"
              @click="telegram.cancelBind()"
              class="shrink-0 text-xs text-fg-muted hover:text-fg-strong transition-colors"
            >取消</button>
            <button
              v-else
              @click="telegram.startBind('user_menu')"
              :disabled="telegram.isBusy"
              class="shrink-0 text-xs px-2.5 py-1 rounded-lg bg-accent hover:bg-accent-hover text-fg-on-accent font-medium transition-colors disabled:opacity-50"
            >綁定</button>
          </div>
          <a
            v-if="telegram.pendingUrl"
            :href="telegram.pendingUrl"
            target="_blank"
            rel="noopener"
            class="block mt-1.5 text-[11px] text-accent underline"
          >瀏覽器擋住了新視窗，點此開啟 Telegram</a>
          <p v-if="telegram.error" class="mt-1.5 text-[11px] text-danger-fg">{{ telegram.error }}</p>
        </div>

        <button
          @click="handleSignOut"
          class="w-full text-left px-4 py-2.5 text-sm text-fg-secondary hover:bg-hover hover:text-danger-fg transition-colors flex items-center gap-2"
        >
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
          </svg>
          登出
        </button>
      </div>
    </template>
  </div>
</template>
