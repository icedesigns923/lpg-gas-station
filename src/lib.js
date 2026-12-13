import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'

export const naira = n => (n < 0 ? '−' : '') + '₦' + Math.abs(Number(n || 0)).toLocaleString('en-NG', { maximumFractionDigits: 2 })
export const kg = n => Number(n || 0).toLocaleString('en-NG', { maximumFractionDigits: 3 }) + ' kg'
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date())
export const time = t => new Date(t).toLocaleTimeString('en-GB', { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit' })

export async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw new Error(error.message)
  return data
}

// Supabase returns at most 1000 rows per request, so read in pages
export async function all(build) {
  let rows = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999)
    if (error) throw new Error(error.message)
    rows = rows.concat(data)
    if (data.length < 1000) return rows
  }
}

export function useLoad(fn, deps = []) {
  const [state, set] = useState({ data: null, error: '' })
  const [n, setN] = useState(0)
  useEffect(() => {
    let live = true
    fn().then(data => live && set({ data, error: '' }), e => live && set({ data: null, error: e.message }))
    return () => { live = false }
  }, [n, ...deps]) // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, reload: useCallback(() => setN(x => x + 1), []) }
}

// CSV opens in Excel. Text starting with = + - @ is prefixed so it cannot run as a formula.
export function downloadCsv(name, rows) {
  if (!rows.length) return
  const cell = v => {
    let s = v == null ? '' : String(v)
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s
    return '"' + s.replace(/"/g, '""') + '"'
  }
  const head = Object.keys(rows[0])
  const text = '﻿' + [head, ...rows.map(r => head.map(h => r[h]))].map(r => r.map(cell).join(',')).join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }))
  a.download = name + '.csv'
  a.click()
  URL.revokeObjectURL(a.href)
}
