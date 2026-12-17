import axios from 'axios'
import type { AxiosError, InternalAxiosRequestConfig } from 'axios'
import { getApiBase, goLogin } from '@/platform'

export const TOKEN_KEY = 'my-pet-token'
export const USER_KEY = 'my-pet-user'
export const REFRESH_KEY = 'my-pet-refresh'

// Web 端走 vite 代理的同源 /api；原生 App 端走用户在登录页填写的服务器地址
const api = axios.create({ timeout: 15000 })

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// 认证类接口本身失败时不再尝试刷新，避免递归
function isAuthPath(url?: string): boolean {
  return !!url && /\/auth\/(login|refresh|logout)$/.test(url)
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(USER_KEY)
  localStorage.removeItem(REFRESH_KEY)
}

class RefreshFailure extends Error {
  kind: 'expired' | 'network'
  constructor(kind: 'expired' | 'network', message: string) {
    super(message)
    this.kind = kind
  }
}

// 同一时刻只发起一次刷新，避免并发请求把刷新令牌轮换两次
let refreshPromise: Promise<string> | null = null

function refreshAccessToken(): Promise<string> {
  if (!refreshPromise) {
    refreshPromise = doRefresh().finally(() => {
      refreshPromise = null
    })
  }
  return refreshPromise
}

async function doRefresh(): Promise<string> {
  const refreshToken = localStorage.getItem(REFRESH_KEY)
  if (!refreshToken) throw new RefreshFailure('expired', '登录已过期，请重新登录')
  try {
    const res = await axios.post(
      `${getApiBase()}/auth/refresh`,
      { refresh_token: refreshToken },
      { timeout: 15000 },
    )
    const { token, refresh_token: nextRefresh, user } = res.data || {}
    if (!token) throw new RefreshFailure('expired', '登录已过期，请重新登录')
    localStorage.setItem(TOKEN_KEY, token)
    if (nextRefresh) localStorage.setItem(REFRESH_KEY, nextRefresh)
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user))
    return token
  } catch (e) {
    if (e instanceof RefreshFailure) throw e
    const status = (e as AxiosError)?.response?.status
    if (status === 400 || status === 401) {
      throw new RefreshFailure('expired', '登录已过期，请重新登录')
    }
    // 网络波动 / IPv6 切换期间刷新失败：保留登录态，等网络恢复后再续期，不强制退出
    throw new RefreshFailure('network', '网络不稳定，请稍后重试')
  }
}

function setAuthHeader(config: InternalAxiosRequestConfig, token: string) {
  const headers = config.headers as unknown as { set?: (k: string, v: string) => void }
  if (headers && typeof headers.set === 'function') {
    headers.set('Authorization', `Bearer ${token}`)
  } else {
    config.headers = { ...(config.headers as object), Authorization: `Bearer ${token}` } as never
  }
}

api.interceptors.request.use((config) => {
  config.baseURL = getApiBase()
  const token = localStorage.getItem(TOKEN_KEY)
  if (token) {
    setAuthHeader(config, token)
  }
  return config
})

api.interceptors.response.use(
  (res) => res,
  async (err: AxiosError) => {
    const config = err.config as (InternalAxiosRequestConfig & { __retried?: boolean; __netRetries?: number }) | undefined
    const status = err.response?.status
    const method = (config?.method || 'get').toLowerCase()

    // 网络抖动（如 IPv6/DDNS 切换瞬间连接失败）：幂等的 GET 请求自动重试两次
    if (config && !err.response && method === 'get' && !isAuthPath(config.url)) {
      const retries = config.__netRetries || 0
      if (retries < 2) {
        config.__netRetries = retries + 1
        await sleep(retries === 0 ? 800 : 2500)
        return api.request(config)
      }
    }

    // 访问令牌过期：用长期刷新令牌静默续期并重放原请求
    if (status === 401 && config && !isAuthPath(config.url)) {
      if (!config.__retried) {
        config.__retried = true
        try {
          const token = await refreshAccessToken()
          setAuthHeader(config, token)
          return api.request(config)
        } catch (e) {
          if (e instanceof RefreshFailure && e.kind === 'network') {
            return Promise.reject(new Error(e.message))
          }
          clearSession()
          goLogin()
          return Promise.reject(new Error('登录已过期，请重新登录'))
        }
      }
      clearSession()
      goLogin()
      return Promise.reject(new Error('登录已过期，请重新登录'))
    }

    const data = err?.response?.data as { error?: string } | undefined
    let message = data?.error || ''
    if (!message) {
      if (status === 413) message = '上传内容过大（HTTP 413）'
      else if (err?.code === 'ECONNABORTED' || /timeout/i.test(err?.message || '')) message = '请求超时，请重试'
      else if (status) message = `请求失败（HTTP ${status}）`
      else message = '网络连接失败，请检查服务器地址'
    }
    if (status === 401) {
      clearSession()
      goLogin()
    }
    return Promise.reject(new Error(message))
  },
)

export default api
