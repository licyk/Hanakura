import { defineStore } from 'pinia';
import { ref } from 'vue';

const KEY = 'hanakura:token';
const EMBEDDED_KEY = 'hanakura:embedded-token';
export const TOKEN_COOKIE = 'hanakura_token';

// Undefined means standalone; null means an embedded page without a usable token. Keep the
// distinction even if storage is unavailable, so an embedded page never overwrites a login.
let embeddedToken: string | null | undefined;

/** Consume the embedding URL before Vue Router builds its hash history. */
export function bootstrapAccessToken(): void {
  const hash = window.location.hash;
  const separator = hash.indexOf('?');
  if (separator >= 0) {
    const params = new URLSearchParams(hash.slice(separator + 1));
    if (params.has('token')) {
      embeddedToken = params.get('token') || null;
      params.delete('token');
      history.replaceState(history.state, '', hash.slice(0, separator) + (params.size ? '?' + params : ''));
      writeEmbeddedToken(embeddedToken);
      return;
    }
  }
  try {
    const saved = sessionStorage.getItem(EMBEDDED_KEY);
    if (saved !== null) embeddedToken = saved || null;
  } catch {
    /* Keep an already bootstrapped token in memory. */
  }
}

function writeEmbeddedToken(value: string | null): void {
  embeddedToken = value;
  try {
    sessionStorage.setItem(EMBEDDED_KEY, value ?? '');
  } catch {
    /* private mode: keep it in memory */
  }
}

function readToken(): string | null {
  if (embeddedToken !== undefined) return embeddedToken;
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function writeCookie(token: string | null) {
  // The cookie lets <img> previews and the socket handshake carry the token; the API also accepts the header.
  document.cookie = token
    ? `${TOKEN_COOKIE}=${encodeURIComponent(token)}; path=/; SameSite=Strict`
    : `${TOKEN_COOKIE}=; path=/; max-age=0; SameSite=Strict`;
}

/** Access token for servers that require one (non-loopback hosts). */
export const useAuthStore = defineStore('auth', () => {
  const token = ref<string | null>(readToken());
  const needed = ref(false);
  if (token.value) writeCookie(token.value);

  function setToken(value: string | null) {
    token.value = value;
    if (embeddedToken !== undefined) writeEmbeddedToken(value);
    else {
      try {
        if (value) localStorage.setItem(KEY, value);
        else localStorage.removeItem(KEY);
      } catch {
        /* private mode: keep it in memory */
      }
    }
    writeCookie(value);
    needed.value = false;
  }
  return { token, needed, setToken };
});
