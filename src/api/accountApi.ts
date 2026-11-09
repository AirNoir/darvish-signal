// AccountService (Go/Gin) — Google SSO 後端。合約見 frontend-login-integration.md、frontend-telegram-integration.md。
// 這是唯一知道後端合約的地方；路徑 / 欄位若變，只改這裡。
//   POST   /api/auth/google        body { credential }  -> 200 { token, user } / 400,401,500
//   GET    /api/auth/me            Authorization: Bearer -> 200 { user } / 401
//   POST   /api/telegram/bind-code Authorization: Bearer -> 200 { url, expires_at } / 401,500,503
//   DELETE /api/telegram/bind      Authorization: Bearer -> 204 / 401,500,503
// credential = Google ID token（1h，只用來換 token）；token = AccountService 自簽 JWT（7d）。
const AUTH_BASE_URL = import.meta.env.VITE_AUTH_BASE_URL ?? '';

// Telegram 綁定資訊：null = 未綁定；沒有 Telegram username 時 username 會是使用者的名字
export interface TelegramBinding {
  username: string;
  bound_at: string;
}

export interface AccountUser {
  email: string;
  name?: string;
  picture?: string | null;
  email_verified?: boolean;
  member_level?: number;
  is_og_member?: boolean; // 創始會員（永久身份，非付費等級）
  telegram?: TelegramBinding | null;
  created_at?: string;
  last_login_at?: string;
}

export interface LoginResponse {
  token: string;
  user: AccountUser;
}

export interface TelegramBindCode {
  url: string; // https://t.me/<bot>?start=<code>，10 分鐘有效、只能用一次
  expires_at: string;
}

// 帶 HTTP status 的錯誤，讓呼叫端能區分 401（憑證無效）、503（功能未啟用）與其他失敗（連線 / 5xx）。
function httpError(status: number, label: string): Error & { status: number } {
  const err = new Error(`HTTP ${status}: ${label}`) as Error & { status: number };
  err.status = status;
  return err;
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export const accountApi = {
  // 用 Google credential 換 AccountService JWT（新使用者會自動註冊）。
  async loginWithGoogle(credential: string): Promise<LoginResponse> {
    const res = await fetch(`${AUTH_BASE_URL}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential })
    });
    if (!res.ok) throw httpError(res.status, 'auth/google');
    return res.json();
  },

  // 用保存的 JWT 確認登入狀態並取回使用者資料（含 user.telegram 綁定狀態）。
  async fetchMe(token: string): Promise<{ user: AccountUser }> {
    const res = await fetch(`${AUTH_BASE_URL}/api/auth/me`, { headers: bearer(token) });
    if (!res.ok) throw httpError(res.status, 'auth/me');
    return res.json();
  },

  // 取得 Telegram 綁定連結。每次呼叫都會讓先前的綁定碼失效。
  // 503 = 該環境未啟用 Telegram 綁定 → 呼叫端應隱藏綁定按鈕。
  async createTelegramBindCode(token: string): Promise<TelegramBindCode> {
    const res = await fetch(`${AUTH_BASE_URL}/api/telegram/bind-code`, {
      method: 'POST',
      headers: bearer(token)
    });
    if (!res.ok) throw httpError(res.status, 'telegram/bind-code');
    return res.json();
  },

  // 解除 Telegram 綁定。204 無 body；未綁定時也回 204。
  async unbindTelegram(token: string): Promise<void> {
    const res = await fetch(`${AUTH_BASE_URL}/api/telegram/bind`, {
      method: 'DELETE',
      headers: bearer(token)
    });
    if (res.status !== 204 && !res.ok) throw httpError(res.status, 'telegram/bind');
  }
};

export default accountApi;
