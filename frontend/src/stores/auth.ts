import { defineStore } from 'pinia'
import type { UserInfo } from '@/types'

const TOKEN_KEY = 'my-pet-token'
const USER_KEY = 'my-pet-user'
const REFRESH_KEY = 'my-pet-refresh'

export const useAuthStore = defineStore('auth', {
  state: () => ({
    token: localStorage.getItem(TOKEN_KEY) || '',
    refreshToken: localStorage.getItem(REFRESH_KEY) || '',
    user: (() => {
      try {
        return JSON.parse(localStorage.getItem(USER_KEY) || 'null') as UserInfo | null
      } catch {
        return null
      }
    })(),
  }),
  getters: {
    isLoggedIn: (s) => !!s.token,
    isAdmin: (s) => s.user?.role === 'admin',
  },
  actions: {
    setAuth(token: string, user: UserInfo, refreshToken = '') {
      this.token = token
      this.refreshToken = refreshToken
      this.user = user
      localStorage.setItem(TOKEN_KEY, token)
      localStorage.setItem(USER_KEY, JSON.stringify(user))
      if (refreshToken) localStorage.setItem(REFRESH_KEY, refreshToken)
      else localStorage.removeItem(REFRESH_KEY)
    },
    setFeaturedPet(petId: string) {
      if (!this.user) return
      this.user = { ...this.user, featured_pet_id: petId }
      localStorage.setItem(USER_KEY, JSON.stringify(this.user))
    },
    clear() {
      this.token = ''
      this.refreshToken = ''
      this.user = null
      localStorage.removeItem(TOKEN_KEY)
      localStorage.removeItem(USER_KEY)
      localStorage.removeItem(REFRESH_KEY)
    },
  },
})
