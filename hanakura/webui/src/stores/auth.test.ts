import { beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.resetModules();
  sessionStorage.clear();
  localStorage.clear();
  history.replaceState(null, '', '/');
});

async function store() {
  const { createPinia } = await import('pinia');
  const { useAuthStore } = await import('@/stores/auth');
  return useAuthStore(createPinia());
}

describe('embedded access credentials', () => {
  it('strips token before router history is created while preserving scope and route state', async () => {
    localStorage.setItem('hanakura:token', 'standalone-test');
    history.replaceState({ existing: true }, '', '/?scope=A#/library?root=A%3Amodels&token=embedded-test&path=loras');
    const { router } = await import('@/router');
    expect(router.options.history.location).not.toContain('token=');
    expect(router.options.history.location).toContain('path=loras');
    expect(location.search).toBe('?scope=A');
    expect(location.hash).not.toContain('token=');
    expect((await store()).token).toBe('embedded-test');
    expect(localStorage.getItem('hanakura:token')).toBe('standalone-test');
    expect(document.cookie).toContain('hanakura_token=embedded-test');
  });

  it('retains the page credential on refresh and accepts a fresh token without changing standalone storage', async () => {
    const { bootstrapAccessToken } = await import('@/stores/auth');
    localStorage.setItem('hanakura:token', 'standalone-test');
    history.replaceState(null, '', '/#/browse?token=first-test');
    bootstrapAccessToken();
    (await store()).setToken('replacement-test');
    vi.resetModules();
    (await import('@/stores/auth')).bootstrapAccessToken();
    expect((await store()).token).toBe('replacement-test');
    history.replaceState(null, '', '/#/library?token=second-test');
    (await import('@/stores/auth')).bootstrapAccessToken();
    expect((await store()).token).toBe('second-test');
    (await store()).setToken(null);
    vi.resetModules();
    (await import('@/stores/auth')).bootstrapAccessToken();
    expect((await store()).token).toBeNull();
    expect(localStorage.getItem('hanakura:token')).toBe('standalone-test');
  });

  it('preserves standalone token persistence without an embedding credential', async () => {
    localStorage.setItem('hanakura:token', 'standalone-test');
    (await import('@/stores/auth')).bootstrapAccessToken();
    const auth = await store();
    expect(auth.token).toBe('standalone-test');
    auth.setToken('next-test');
    expect(localStorage.getItem('hanakura:token')).toBe('next-test');
    expect(sessionStorage.getItem('hanakura:embedded-token')).toBeNull();
  });
});
