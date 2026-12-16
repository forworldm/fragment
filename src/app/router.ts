import { createRouter, createWebHashHistory, type Router } from 'vue-router'
import HomeView from '@/views/HomeView.vue'

/** Compatibility with `fragment`-style `#node/<encoded>` links (called explicitly from `main.ts`). */
export function normalizeLegacyHash(): void {
  if (typeof window !== 'undefined' && window.location.hash.startsWith('#node/')) {
    window.location.replace(`#/${window.location.hash.slice(1)}`)
  }
}

/**
 * Hash history + Vite `base: './'` lets `dist/` run from any static root or subpath
 * without server-side SPA rewrites, and preserves encoded slashes in Bling node IDs
 * such as `a/b` (`#/node/a%2Fb`) vs `a%2Fb` (`#/node/a%252Fb`).
 */
export function createAppRouter(): Router {
  return createRouter({
    history: createWebHashHistory(),
    routes: [
      { path: '/', name: 'home', component: HomeView },
      {
        path: '/node/:id',
        name: 'node',
        component: () => import('@/views/NodeView.vue'),
        props: (route) => {
          const raw = route.params.id
          return { id: Array.isArray(raw) ? raw.join('/') : String(raw ?? '') }
        },
      },
      { path: '/:rest(.*)*', redirect: '/' },
    ],
    scrollBehavior: (_to, _from, saved) => saved ?? { top: 0 },
  })
}
