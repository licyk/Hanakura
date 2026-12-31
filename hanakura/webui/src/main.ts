import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { createPinia } from 'pinia';
import { createApp } from 'vue';
import App from '@/App.vue';
import { ApiError } from '@/api/client';
import { useAuthStore } from '@/stores/auth';
import { router } from '@/router';
import '@/theme/tokens.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      // Client errors (bad input, not found, needs a token) are not worth retrying.
      retry: (count, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
    },
  },
});

const pinia = createPinia();
const app = createApp(App).use(pinia);
// An embedding application may supply the access token in the initial URL fragment. Never
// send it as a request URL or leave it in the view's location while navigating.
const hash = window.location.hash;
const separator = hash.indexOf('?');
if (separator >= 0) {
  const params = new URLSearchParams(hash.slice(separator + 1));
  const token = params.get('token');
  if (token) {
    params.delete('token');
    history.replaceState(history.state, '', hash.slice(0, separator) + (params.size ? '?' + params : ''));
    useAuthStore(pinia).setToken(token);
  }
}
app.use(router).use(VueQueryPlugin, { queryClient }).mount('#app');
