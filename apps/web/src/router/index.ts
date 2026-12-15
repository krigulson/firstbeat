import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import { normalizeRoomCode } from '@/lib/format'
import LandingView from '@/screens/LandingView.vue'
import { useIdentityStore } from '@/stores/identity'
import { useSessionsStore } from '@/stores/sessions'

declare module 'vue-router' {
  interface RouteMeta {
    /** A player profile (name + avatar) is needed first → /profile?next=… */
    requiresIdentity?: boolean
    /** Stable key for the page transition (e.g. keep the room view mounted across param changes). */
    transitionKey?: string
  }
}

export const routes: RouteRecordRaw[] = [
  { path: '/', name: 'landing', component: LandingView },
  { path: '/profile', name: 'profile', component: () => import('@/screens/ProfileView.vue') },
  {
    path: '/create',
    name: 'create',
    component: () => import('@/screens/CreateView.vue'),
    meta: { requiresIdentity: true },
  },
  {
    path: '/join/:code?',
    name: 'join',
    component: () => import('@/screens/JoinView.vue'),
  },
  {
    path: '/room/:code',
    name: 'room',
    component: () => import('@/screens/RoomView.vue'),
    meta: { transitionKey: 'room' },
    beforeEnter: (to) => {
      const code = normalizeRoomCode(String(to.params.code ?? ''))
      // No session for this room on this device → go through the join flow.
      if (!useSessionsStore().get(code, 'player')) return { name: 'join', params: { code } }
      return true
    },
  },
  {
    path: '/spotify/:result',
    name: 'spotify-result',
    component: () => import('@/screens/SpotifyResultView.vue'),
  },
  {
    path: '/tv/:code?',
    name: 'tv',
    component: () => import('@/screens/TvView.vue'),
    meta: { transitionKey: 'tv' },
  },
]

if (import.meta.env.DEV) {
  routes.push({
    path: '/dev/screens',
    name: 'dev-screens',
    component: () => import('@/dev/ScreenGallery.vue'),
  })
}

routes.push({ path: '/:pathMatch(.*)*', redirect: '/' })

export function createAppRouter() {
  const router = createRouter({
    history: createWebHistory(import.meta.env.BASE_URL),
    routes,
    scrollBehavior: () => ({ top: 0 }),
  })
  router.beforeEach((to) => {
    if (to.meta.requiresIdentity && !useIdentityStore().hasIdentity) {
      return { name: 'profile', query: { next: to.fullPath } }
    }
    return true
  })
  return router
}
