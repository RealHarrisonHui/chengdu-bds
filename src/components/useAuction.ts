'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { AuctionState } from '@/lib/types'
import type { BidHistoryEntry } from '@/lib/store/memory'

export interface LiveAuction extends AuctionState {
  history: BidHistoryEntry[]
}

/**
 * Live auction state.
 *
 * Polls while the tab is visible. With Supabase configured this is where a Realtime
 * subscription on `bids` replaces the interval — the shape the components consume
 * stays identical either way, so that swap touches only this file.
 */
export function useAuction(initial: LiveAuction, intervalMs = 5000) {
  const [state, setState] = useState<LiveAuction>(initial)
  const [stale, setStale] = useState(false)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/auction', { cache: 'no-store' })
      if (!res.ok) throw new Error(String(res.status))
      setState(await res.json())
      setStale(false)
    } catch {
      // A dropped poll isn't worth showing an error for; flag it and keep trying.
      setStale(true)
    }
  }, [])

  useEffect(() => {
    function start() {
      if (timer.current) return
      timer.current = setInterval(refresh, intervalMs)
    }
    function stop() {
      if (!timer.current) return
      clearInterval(timer.current)
      timer.current = null
    }

    function onVisibility() {
      if (document.visibilityState === 'visible') {
        refresh()
        start()
      } else {
        stop()
      }
    }

    if (document.visibilityState === 'visible') start()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [refresh, intervalMs])

  /** Apply a known-good state immediately, e.g. straight after a bid. */
  const apply = useCallback((next: AuctionState) => {
    setState((prev) => ({ ...prev, ...next }))
  }, [])

  return { state, refresh, apply, stale }
}

/** Ticking countdown. Returns null once the deadline has passed. */
export function useCountdown(iso: string) {
  const target = Date.parse(iso)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  const ms = target - now
  if (!Number.isFinite(target)) return null
  if (ms <= 0) return null

  const total = Math.floor(ms / 1000)
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
    /** Inside the anti-snipe window, worth flagging in the UI. */
    urgent: ms < 5 * 60_000,
  }
}
