'use client'

// Browser connectivity plus a lightweight reachability check to the deployed
// Next.js application. This is NOT a Supabase/PostgreSQL health check.
import { useEffect, useState } from 'react'
import { countBlockedOfflineOperations, countPendingOfflineOperations, subscribeToOutboxChanges } from '@/lib/offline/outbox'

async function checkApplicationReachability(timeoutMs = 4000): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false

  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch('/api/health', {
      method: 'HEAD',
      cache: 'no-store',
      signal: controller.signal,
    })
    return response.ok
  } catch {
    return false
  } finally {
    window.clearTimeout(timer)
  }
}

export function useNetworkStatus() {
  const [isOnline, setIsOnline] = useState(false)

  useEffect(() => {
    let disposed = false
    let checking = false

    const refresh = async () => {
      if (checking) return
      checking = true
      const reachable = await checkApplicationReachability()
      if (!disposed) setIsOnline(reachable)
      checking = false
    }

    void refresh()
    const handleOnline = () => { void refresh() }
    const handleOffline = () => setIsOnline(false)
    const interval = window.setInterval(() => { void refresh() }, 30_000)

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    return () => {
      disposed = true
      window.clearInterval(interval)
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  return isOnline
}

export function usePendingSyncCount(): number {
  const [count, setCount] = useState(0)

  useEffect(() => {
    let cancelled = false

    const refresh = async () => {
      try {
        const next = await countPendingOfflineOperations()
        if (!cancelled) setCount(next)
      } catch {
        // IndexedDB can be unavailable (private browsing, old browsers, etc.).
      }
    }

    void refresh()
    const unsubscribe = subscribeToOutboxChanges(() => { void refresh() })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  return count
}

export function useBlockedSyncCount(): number {
  const [count, setCount] = useState(0)

  useEffect(() => {
    let cancelled = false

    const refresh = async () => {
      try {
        const next = await countBlockedOfflineOperations()
        if (!cancelled) setCount(next)
      } catch {
        // IndexedDB can be unavailable; there is simply no local count to show.
      }
    }

    void refresh()
    const unsubscribe = subscribeToOutboxChanges(() => { void refresh() })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  return count
}
