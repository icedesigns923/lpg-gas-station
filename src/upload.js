// Reads the delivery file saved from Excel as CSV
export const TEMPLATE = [{ date: '2026-01-31', invoice: 'INV-001', kg_invoiced: 1000, kg_received: 995, cost: 1000000, transport: 50000 }]

function cells(line, sep) {
  const out = ['']
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (quoted && c === '"' && line[i + 1] === '"') { out[out.length - 1] += '"'; i++ }
    else if (c === '"') quoted = !quoted
    else if (c === sep && !quoted) out.push('')
    else out[out.length - 1] += c
  }
  return out.map(x => x.trim())
}

export function readDeliveries(text) {
  const lines = text.replace(/^\ufeff/, '').split(/\r?\n/).filter(l => l.replace(/[,;"\s]/g, ''))
  if (lines.length < 2) throw new Error('The file has no deliveries in it')
  const sep = lines[0].includes(';') ? ';' : ','
  const head = cells(lines[0], sep).map(h => h.toLowerCase())
  const missing = Object.keys(TEMPLATE[0]).filter(k => k !== 'transport' && !head.includes(k))
  if (missing.length) throw new Error('Missing column: ' + missing.join(', '))
  return lines.slice(1).map((line, n) => {
    const values = cells(line, sep)
    const row = Object.fromEntries(head.map((h, i) => [h, values[i] ?? '']))
    const fail = what => { throw new Error(`Line ${n + 2}: check the ${what}`) }
    const number = (k, fallback) => {
      const s = (row[k] || '').replace(/[₦,\s]/g, '')
      if (!s && fallback !== undefined) return fallback
      const x = Number(s)
      if (!s || !Number.isFinite(x) || x < 0) fail(k)
      return x
    }
    // accepts 2026-01-31 or 31/01/2026 (day first)
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(row.date)
    const date = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : row.date
    const d = new Date(date + 'T00:00:00Z')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== date) fail('date')
    if (!row.invoice) fail('invoice number')
    return {
      date, invoice: row.invoice, kg_invoiced: number('kg_invoiced'), kg_received: number('kg_received'),
      cost: number('cost'), transport: number('transport', 0),
    }
  })
}
