import { useEffect, useState } from 'react'
import { getSetting, putSetting } from '../api/client'
import {
  DEFAULT_INDICATORS,
  DEFAULT_USER_EMAS,
  DEFAULT_USER_SMAS,
  cleanIndicators,
  cleanPeriods,
  type IndicatorSettings,
} from './sma'

/* The stock chart's own settings — the user's EMA periods, SMA periods and
 * indicator parameters. Each is saved in a backend setting so the PC and the
 * phone share it, with a localStorage copy for an instant first paint (same
 * pattern as the Dashboard layout). One shared store per setting, so every open
 * chart updates together. */

type Store<T> = {
  current: T
  loaded: boolean
  subs: Set<(v: T) => void>
}

function makeSynced<T>(key: string, ls: string, fallback: T, clean: (v: unknown) => T | null) {
  const store: Store<T> = { current: fallback, loaded: false, subs: new Set() }
  try {
    const v = clean(JSON.parse(localStorage.getItem(ls) || 'null'))
    if (v != null) store.current = v
  } catch {
    /* private mode / bad JSON — keep the default */
  }
  const publish = (v: T) => {
    store.current = v
    store.subs.forEach((f) => f(v))
  }
  const keep = (v: T) => {
    try {
      localStorage.setItem(ls, JSON.stringify(v))
    } catch {
      /* ignore */
    }
  }
  return function useSynced(): [T, (v: T) => void] {
    const [v, setV] = useState(store.current)
    useEffect(() => {
      store.subs.add(setV)
      if (!store.loaded) {
        store.loaded = true
        getSetting<T>(key)
          .then((r) => {
            const got = clean(r.value)
            if (got != null) {
              keep(got)
              publish(got)
            }
          })
          .catch(() => {})
      }
      return () => {
        store.subs.delete(setV)
      }
    }, [])
    const save = (next: T) => {
      const val = clean(next) ?? fallback
      keep(val)
      publish(val)
      void putSetting(key, val).catch(() => {})
    }
    return [v, save]
  }
}

const periods = (v: unknown) => {
  const p = cleanPeriods(v)
  return p.length ? p : null
}

/** The stock chart's EMA periods (setting `chart_emas`). */
export const useEmaPeriods = makeSynced<number[]>('chart_emas', 'chart.emas', DEFAULT_USER_EMAS, periods)
/** The stock chart's SMA periods (setting `chart_smas`). */
export const useSmaPeriods = makeSynced<number[]>('chart_smas', 'chart.smas', DEFAULT_USER_SMAS, periods)
/** Bollinger / MACD / RSI / Stochastic parameters (setting `chart_indicators`). */
export const useIndicatorSettings = makeSynced<IndicatorSettings>(
  'chart_indicators',
  'chart.indicators',
  DEFAULT_INDICATORS,
  cleanIndicators,
)
