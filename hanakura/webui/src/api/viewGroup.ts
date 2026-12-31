// The document query, rather than a route query, keeps the group's roots in scope across SPA views.
export const viewGroup = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('scope') || null;
