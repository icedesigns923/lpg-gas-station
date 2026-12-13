import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY

// DEMO database kept in this browser only. Used when VITE_DEMO_MODE=true and no Supabase keys are set.
function createMockSupabase() {
  const lagosDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date())
  const nowIso = () => new Date().toISOString()

  const STORAGE_KEY = 'lpg_station_mock_db_v1'
  const SESSION_KEY = 'lpg_station_mock_session_v1'

  const defaultDb = () => ({
    profiles: [
      { id: '00000000-0000-0000-0000-00000000000a', full_name: 'Station Admin', role: 'admin', active: true },
      { id: '00000000-0000-0000-0000-00000000000b', full_name: 'Day Operator', role: 'operator', active: true },
      { id: '00000000-0000-0000-0000-00000000000c', full_name: 'Station Accountant', role: 'accountant', active: true },
    ],
    settings: [
      {
        id: 1,
        station_name: 'My gas station',
        price_per_kg: 1200,
        has_totalizer: false,
        stock_tolerance_kg: 20,
        opening_stock_kg: 2500,
        opening_bank: 500000,
        avg_cost_per_kg: 900,
      },
    ],
    days: [],
    sales: [],
    expenses: [],
    suppliers: [],
    deliveries: [],
    payments: [],
    adjustments: [],
    corrections: [],
    products: [],
    product_purchases: [],
    product_sales: [],
    product_adjustments: [],
    audit_log: [],
  })

  const loadDb = () => {
    const base = defaultDb()
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null
      if (!raw) return base
      const parsed = JSON.parse(raw)
      for (const k of Object.keys(base)) {
        if (Array.isArray(parsed?.[k])) base[k] = parsed[k]
      }
      if (!base.settings.length) base.settings = defaultDb().settings
      if (!base.profiles.length) base.profiles = defaultDb().profiles
    } catch { /* fallback to defaultDb */ }
    return base
  }

  let lastRaw = null
  const db = loadDb()
  try {
    lastRaw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null
  } catch { /* ignore */ }

  const maxId = (arr, fn = x => Number(x.id || 0)) => arr.reduce((m, x) => Math.max(m, fn(x)), 0)
  let saleSeq = maxId(db.sales, s => Number(String(s.ref || '').replace(/^S-/, '')) || 0) + 1
  let nextExpenseId = maxId(db.expenses) + 1
  let nextSupplierId = maxId(db.suppliers) + 1
  let nextDeliveryId = maxId(db.deliveries) + 1
  let nextPaymentId = maxId(db.payments) + 1
  let nextAdjustmentId = maxId(db.adjustments) + 1
  let nextAuditId = maxId(db.audit_log) + 1

  const refreshSeqs = () => {
    saleSeq = maxId(db.sales, s => Number(String(s.ref || '').replace(/^S-/, '')) || 0) + 1
    nextExpenseId = maxId(db.expenses) + 1
    nextSupplierId = maxId(db.suppliers) + 1
    nextDeliveryId = maxId(db.deliveries) + 1
    nextPaymentId = maxId(db.payments) + 1
    nextAdjustmentId = maxId(db.adjustments) + 1
    nextAuditId = maxId(db.audit_log) + 1
  }

  const syncDb = () => {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null
      if (raw && raw !== lastRaw) {
        const parsed = JSON.parse(raw)
        for (const k of Object.keys(db)) {
          if (Array.isArray(parsed?.[k])) db[k] = parsed[k]
        }
        lastRaw = raw
        refreshSeqs()
      }
    } catch { /* ignore storage errors */ }
  }

  const saveDb = () => {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = JSON.stringify(db)
        localStorage.setItem(STORAGE_KEY, raw)
        lastRaw = raw
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('lpg-db-change'))
      }
    } catch { /* ignore quota errors */ }
  }

  const loadSession = () => {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(SESSION_KEY) : undefined
      if (raw === null || raw === undefined) {
        return { user: { id: db.profiles[0].id, email: 'admin@station.local' } }
      }
      return raw ? JSON.parse(raw) : null
    } catch {
      return { user: { id: db.profiles[0].id, email: 'admin@station.local' } }
    }
  }

  const saveSession = (session) => {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SESSION_KEY, session ? JSON.stringify(session) : '')
      }
    } catch { /* ignore storage errors */ }
  }

  let currentSession = loadSession()
  const listeners = new Set()
  const notify = (event, session) => {
    for (const cb of listeners) {
      try { cb(event, session) } catch { /* ignore listener errors */ }
    }
  }

  const uid = () => currentSession?.user?.id || null
  const currentProfile = () => db.profiles.find(p => p.id === uid() && p.active) || null
  const myRole = () => currentProfile()?.role || null
  const need = (...roles) => {
    const r = myRole()
    if (!r || !roles.includes(r)) throw new Error('You do not have permission to do this')
  }

  const logAudit = (action, table_name, old_row, new_row) => {
    db.audit_log.push({
      id: nextAuditId++,
      at: nowIso(),
      actor: uid(),
      action,
      table_name,
      old_row: old_row ? { ...old_row } : null,
      new_row: new_row ? { ...new_row } : null,
    })
    saveDb()
  }

  const money = n => Math.round(n * 100) / 100
  const nextId = table => maxId(db[table]) + 1
  const productSalesIn = (from, to) => db.product_sales.filter(s => s.reversed_at == null && s.day >= from && s.day <= to)
  const latestCorrection = saleId => db.corrections.filter(c => c.sale_id === saleId).sort((a, b) => b.id - a.id)[0]

  const bookStock = () => {
    const s = db.settings[0]
    const approvedDeliveries = db.deliveries
      .filter(d => d.status === 'approved')
      .reduce((acc, d) => acc + Number(d.kg_received), 0)
    const adj = db.adjustments.reduce((acc, a) => acc + Number(a.kg), 0)
    const closedUsed = db.days
      .filter(d => d.closed_at != null)
      .reduce((acc, d) => acc + Number(d.used_kg || 0), 0)
    const openDays = new Set(db.days.filter(d => d.closed_at == null).map(d => d.day))
    const openSold = db.sales
      .filter(x => openDays.has(x.day) && x.reversed_at == null)
      .reduce((acc, x) => acc + Number(x.kg), 0)
    const corrected = db.corrections
      .filter(c => {
        const sale = db.sales.find(x => x.id === c.sale_id)
        const day = db.days.find(d => d.day === sale?.day)
        return day && day.closing_meter == null
      })
      .reduce((acc, c) => acc + Number(c.kg_delta), 0)
    return Number(s.opening_stock_kg) + approvedDeliveries + adj - closedUsed - openSold - corrected
  }

  const supplierBalances = () => {
    need('admin', 'accountant')
    return [...db.suppliers]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(u => {
        const deliv = db.deliveries
          .filter(d => d.supplier_id === u.id && d.status === 'approved')
          .reduce((acc, d) => acc + Number(d.product_cost) + Number(d.transport_cost), 0)
        const paid = db.payments
          .filter(p => p.supplier_id === u.id)
          .reduce((acc, p) => acc + Number(p.amount), 0)
        const goods = db.product_purchases
          .filter(x => x.supplier_id === u.id && x.status === 'approved')
          .reduce((acc, x) => acc + money(Number(x.qty) * Number(x.unit_cost)), 0)
        return { id: u.id, name: u.name, balance: Number(u.opening_balance) + deliv + goods - paid }
      })
  }

  const profitLoss = (p_from, p_to) => {
    need('admin', 'accountant')
    const validSales = db.sales.filter(s => s.reversed_at == null && s.day >= p_from && s.day <= p_to)
    const fixes = db.corrections.filter(c => c.day >= p_from && c.day <= p_to)
    const plus = k => fixes.reduce((acc, c) => acc + Number(c[k]), 0)
    const revenue = validSales.reduce((acc, s) => acc + Number(s.total), 0) + plus('total_delta')
    const kg = validSales.reduce((acc, s) => acc + Number(s.kg), 0) + plus('kg_delta')
    const cost_of_gas = Math.round((validSales.reduce((acc, s) => acc + Number(s.kg) * Number(s.cost_per_kg), 0) + plus('cost_delta')) * 100) / 100
    const expenses = db.expenses
      .filter(e => e.status === 'approved' && e.day >= p_from && e.day <= p_to)
      .reduce((acc, e) => acc + Number(e.amount), 0)
    const goods = productSalesIn(p_from, p_to)
    const product_revenue = goods.reduce((acc, s) => acc + Number(s.total), 0)
    const allRevenue = revenue + product_revenue
    const allCost = money(cost_of_gas + goods.reduce((acc, s) => acc + Number(s.qty) * Number(s.unit_cost), 0))
    return {
      product_revenue,
      revenue: allRevenue,
      kg,
      cost_of_gas: allCost,
      gross_profit: allRevenue - allCost,
      expenses,
      net_profit: allRevenue - allCost - expenses,
    }
  }

  const cashbook = (p_from, p_to) => {
    need('admin', 'accountant')
    const rows = []
    for (const s of db.sales) {
      if (s.reversed_at != null) continue
      rows.push({
        day: s.day,
        description: `${s.ref} sale (${s.pay_method})`,
        cash: s.pay_method === 'cash' ? Number(s.total) : 0,
        bank: s.pay_method !== 'cash' ? Number(s.total) : 0,
      })
    }
    for (const s of db.product_sales) {
      if (s.reversed_at != null) continue
      rows.push({
        day: s.day, description: `${s.ref} product sale (${s.pay_method})`,
        cash: s.pay_method === 'cash' ? Number(s.total) : 0, bank: s.pay_method !== 'cash' ? Number(s.total) : 0,
      })
    }
    for (const c of db.corrections) {
      const sale = db.sales.find(s => s.id === c.sale_id)
      rows.push({ day: c.day, description: `Correction to ${sale?.ref}: ${c.reason}`, cash: Number(c.cash_delta), bank: Number(c.bank_delta) })
    }
    for (const e of db.expenses) {
      if (e.status !== 'approved') continue
      rows.push({
        day: e.day,
        description: `${e.category}: ${e.description}`,
        cash: e.paid_from === 'cash' ? -Number(e.amount) : 0,
        bank: e.paid_from === 'bank' ? -Number(e.amount) : 0,
      })
    }
    for (const p of db.payments) {
      const sup = db.suppliers.find(u => u.id === p.supplier_id)
      const desc = (p.kind === 'deposit' ? 'Cash taken to bank, ' : `Paid ${sup?.name || ''}, `) + p.reference
      rows.push({
        day: p.day,
        description: desc,
        cash: p.paid_from === 'cash' ? -Number(p.amount) : 0,
        bank: p.kind === 'deposit' ? Number(p.amount) : p.paid_from === 'bank' ? -Number(p.amount) : 0,
      })
    }
    return rows
      .filter(r => r.day >= p_from && r.day <= p_to)
      .sort((a, b) => a.day.localeCompare(b.day) || a.description.localeCompare(b.description))
  }

  const runRpc = (name, args = {}) => {
    const todayStr = lagosDate()
    switch (name) {
      case 'save_settings': {
        need('admin')
        const s = db.settings[0]
        const started = db.days.length > 0
        const openDay = db.days.find(d => d.closed_at == null)
        if (started && openDay && Boolean(args.p_totalizer) !== Boolean(s.has_totalizer)) {
          throw new Error('Close the day before changing the dispenser setting')
        }
        const prev = { ...s }
        s.station_name = args.p_name
        s.price_per_kg = Number(args.p_price)
        s.has_totalizer = Boolean(args.p_totalizer)
        s.stock_tolerance_kg = Number(args.p_tolerance)
        if (!started) {
          if (args.p_opening_stock != null) s.opening_stock_kg = Number(args.p_opening_stock)
          if (args.p_opening_cost != null) s.avg_cost_per_kg = Number(args.p_opening_cost)
          if (args.p_opening_bank != null) s.opening_bank = Number(args.p_opening_bank)
        }
        logAudit('UPDATE', 'settings', prev, s)
        return null
      }
      case 'set_user': {
        need('admin')
        if (args.p_id === uid() && (args.p_role !== 'admin' || !args.p_active)) {
          throw new Error('You cannot remove your own administrator access')
        }
        const p = db.profiles.find(x => x.id === args.p_id)
        if (p) {
          const prev = { ...p }
          p.full_name = args.p_name
          p.role = args.p_role
          p.active = Boolean(args.p_active)
          logAudit('UPDATE', 'profiles', prev, p)
        }
        return null
      }
      case 'current_day': {
        need('admin', 'operator', 'accountant')
        const d = db.days.find(x => x.closed_at == null)
        return d ? { day: d.day, opening_meter: d.opening_meter } : null
      }
      case 'open_day': {
        need('admin', 'operator')
        const s = db.settings[0]
        if (Number(s.price_per_kg) <= 0) throw new Error('The administrator must set the price per kg first')
        if (db.days.some(d => d.closed_at == null)) throw new Error('A day is already open')
        if (db.days.some(d => d.day === todayStr)) throw new Error('Today has already been closed')
        const prev = [...db.days].sort((a, b) => b.day.localeCompare(a.day))[0]
        if (s.has_totalizer) {
          if (args.p_meter == null || Number.isNaN(Number(args.p_meter))) throw new Error('Enter the dispenser reading')
          if (prev?.closing_meter != null && Number(args.p_meter) < Number(prev.closing_meter)) {
            throw new Error('The reading is lower than the last closing reading')
          }
        }
        const row = {
          day: todayStr,
          opened_at: nowIso(),
          opened_by: uid(),
          opening_float: Number(args.p_float),
          previous_cash: prev?.cash_counted ?? null,
          opening_meter: s.has_totalizer ? Number(args.p_meter) : null,
          previous_meter: prev?.closing_meter ?? null,
          closed_at: null,
          closed_by: null,
          closing_meter: null,
          test_kg: null,
          cash_counted: null,
          measured_kg: null,
          measurement_note: null,
          used_kg: null,
          unexplained_kg: null,
          cash_expected: null,
          expected_stock_kg: null,
        }
        db.days.push(row)
        logAudit('INSERT', 'days', null, row)
        return null
      }
      case 'record_sale': {
        need('admin', 'operator')
        const s = db.settings[0]
        const existing = db.sales.find(x => x.id === args.p_id)
        if (existing) {
          if (existing.operator_id !== uid()) throw new Error('Duplicate sale ID')
          const { cost_per_kg: _hidden, ...pub } = existing
          return pub
        }
        const d = db.days.find(x => x.closed_at == null)
        if (!d) throw new Error('Open the day before selling')
        const pKg = Number(args.p_kg)
        if (!pKg || pKg <= 0) throw new Error('Enter the quantity of gas')
        const discount = Number(args.p_discount || 0)
        const total = Math.round(pKg * Number(s.price_per_kg) * 100) / 100 - discount
        if (discount < 0 || total <= 0) throw new Error('Check the discount')
        const payRef = (args.p_ref || '').trim()
        if (args.p_method !== 'cash' && !payRef) throw new Error('Enter the payment reference')
        const row = {
          id: args.p_id,
          ref: 'S-' + String(saleSeq++).padStart(6, '0'),
          day: d.day,
          created_at: nowIso(),
          operator_id: uid(),
          customer_name: (args.p_customer || '').trim() || 'Walk-in',
          phone: (args.p_phone || '').trim(),
          kg: pKg,
          price_per_kg: Number(s.price_per_kg),
          discount,
          total,
          cost_per_kg: Number(s.avg_cost_per_kg),
          pay_method: args.p_method,
          pay_ref: payRef,
          confirmed_at: null,
          confirmed_by: null,
          reversed_at: null,
          reversed_by: null,
          reverse_reason: null,
        }
        db.sales.push(row)
        logAudit('INSERT', 'sales', null, row)
        const { cost_per_kg: _hidden, ...pub } = row
        return pub
      }
      case 'reverse_sale': {
        need('admin')
        const reason = (args.p_reason || '').trim()
        if (!reason) throw new Error('A reason is required')
        const openDay = db.days.find(d => d.closed_at == null)
        const sale = db.sales.find(s => s.id === args.p_id && openDay && s.day === openDay.day && s.reversed_at == null)
        if (!sale) throw new Error('Only a sale from the open day can be reversed, and only once')
        const prev = { ...sale }
        sale.reversed_at = nowIso()
        sale.reversed_by = uid()
        sale.reverse_reason = reason
        logAudit('UPDATE', 'sales', prev, sale)
        return null
      }
      case 'correct_sale': {
        need('admin')
        const reason = (args.p_reason || '').trim()
        if (!reason) throw new Error('A reason is required')
        const sale = db.sales.find(s => s.id === args.p_id && s.reversed_at == null)
        if (!sale) throw new Error('This sale was not found or has been reversed')
        if (!db.days.some(d => d.day === sale.day && d.closed_at != null)) {
          throw new Error('The day is still open: reverse the sale and record it again')
        }
        const kgNew = Number(args.p_kg)
        if (args.p_kg == null || !(kgNew >= 0)) throw new Error('Enter the quantity of gas')
        const old = latestCorrection(sale.id) || sale
        const round = n => Math.round(n * 100) / 100
        const discount = kgNew === 0 ? 0 : Number(args.p_discount || 0)
        const total = kgNew === 0 ? 0 : round(kgNew * Number(sale.price_per_kg) - discount)
        if (discount < 0 || (kgNew > 0 && total <= 0)) throw new Error('Check the discount')
        const method = args.p_method
        const ref = method === 'cash' ? '' : (args.p_ref || '').trim()
        if (kgNew > 0 && method !== 'cash' && !ref) throw new Error('Enter the payment reference')
        if (kgNew === Number(old.kg) && total === Number(old.total) && method === old.pay_method && ref === old.pay_ref) {
          throw new Error('Nothing has changed')
        }
        const cashOf = (m, t) => (m === 'cash' ? Number(t) : 0)
        const bankOf = (m, t) => (m !== 'cash' ? Number(t) : 0)
        const cash_delta = round(cashOf(method, total) - cashOf(old.pay_method, old.total))
        const openDay = db.days.find(d => d.closed_at == null)
        if (args.p_money_moved && cash_delta !== 0 && !openDay) {
          throw new Error('Open the day before handing back or collecting cash')
        }
        const row = {
          id: maxId(db.corrections) + 1, sale_id: sale.id, day: openDay ? openDay.day : todayStr,
          created_at: nowIso(), created_by: uid(), reason, kg: kgNew, discount, total, pay_method: method, pay_ref: ref,
          kg_delta: kgNew - Number(old.kg), total_delta: round(total - Number(old.total)),
          cost_delta: round((kgNew - Number(old.kg)) * Number(sale.cost_per_kg)),
          cash_delta, bank_delta: round(bankOf(method, total) - bankOf(old.pay_method, old.total)),
          money_moved: Boolean(args.p_money_moved),
        }
        db.corrections.push(row)
        if (total !== Number(old.total) || method !== old.pay_method || ref !== old.pay_ref) {
          sale.confirmed_at = null
          sale.confirmed_by = null
        }
        logAudit('INSERT', 'corrections', null, row)
        return null
      }
      case 'confirm_payment': {
        need('admin', 'accountant')
        const sale = db.sales.find(s => s.id === args.p_id && s.confirmed_at == null && s.reversed_at == null)
        const now = sale && (latestCorrection(sale.id) || sale)
        if (!sale || now.pay_method === 'cash' || !(Number(now.total) > 0)) throw new Error('This payment cannot be confirmed')
        const prev = { ...sale }
        sale.confirmed_at = nowIso()
        sale.confirmed_by = uid()
        logAudit('UPDATE', 'sales', prev, sale)
        return null
      }
      case 'add_expense': {
        need('admin', 'operator', 'accountant')
        const desc = (args.p_description || '').trim()
        if (!desc || !(Number(args.p_amount) > 0)) throw new Error('Check the expense details')
        const row = {
          id: nextExpenseId++,
          created_at: nowIso(),
          created_by: uid(),
          description: desc,
          category: args.p_category,
          amount: Number(args.p_amount),
          paid_from: args.p_from,
          status: 'waiting',
          decided_by: null,
          decided_at: null,
          day: null,
        }
        db.expenses.push(row)
        logAudit('INSERT', 'expenses', null, row)
        return null
      }
      case 'decide_expense': {
        need('admin')
        const e = db.expenses.find(x => x.id === args.p_id && x.status === 'waiting')
        if (!e) throw new Error('This expense was already decided')
        const d = db.days.find(x => x.closed_at == null)
        if (args.p_approve && e.paid_from === 'cash' && !d) {
          throw new Error('Open the day before approving a cash expense')
        }
        const prev = { ...e }
        e.status = args.p_approve ? 'approved' : 'rejected'
        e.decided_by = uid()
        e.decided_at = nowIso()
        e.day = args.p_approve ? (d ? d.day : todayStr) : null
        logAudit('UPDATE', 'expenses', prev, e)
        return null
      }
      case 'add_supplier': {
        need('admin', 'accountant')
        const nameTrim = (args.p_name || '').trim()
        if (!nameTrim) throw new Error('Enter the supplier name')
        if (db.suppliers.some(s => s.name === nameTrim)) throw new Error('Supplier already exists')
        const row = {
          id: nextSupplierId++,
          name: nameTrim,
          phone: args.p_phone || '',
          opening_balance: Number(args.p_opening_balance || 0),
        }
        db.suppliers.push(row)
        logAudit('INSERT', 'suppliers', null, row)
        return null
      }
      case 'set_reorder': {
        need('admin')
        const s = db.settings[0]
        if (!(args.p_level >= 0) || !(args.p_qty >= 0)) throw new Error('Check the reorder figures')
        const prev = { ...s }
        s.reorder_level_kg = Number(args.p_level)
        s.reorder_qty_kg = Number(args.p_qty)
        logAudit('UPDATE', 'settings', prev, s)
        return null
      }
      case 'set_supplier_price': {
        need('admin', 'accountant')
        const u = db.suppliers.find(x => x.id === args.p_id)
        if (!u) throw new Error('Supplier not found')
        if (!(args.p_price > 0)) throw new Error('Enter a price above zero')
        const prev = { ...u }
        u.price_per_kg = Number(args.p_price)
        logAudit('UPDATE', 'suppliers', prev, u)
        return null
      }
      case 'add_deliveries': {
        need('admin', 'accountant')
        const before = db.deliveries.length
        const auditBefore = db.audit_log.length
        args.p_rows.forEach((r, i) => {
          try {
            if (!(Number(r.kg_invoiced) > 0 && Number(r.kg_received) > 0 && Number(r.cost) > 0 && Number(r.transport || 0) >= 0 && r.date && String(r.invoice).trim())) {
              throw new Error('Check the figures')
            }
            runRpc('add_delivery', {
              p_supplier: args.p_supplier, p_date: r.date, p_invoice: r.invoice, p_kg_invoiced: r.kg_invoiced,
              p_kg_received: r.kg_received, p_cost: r.cost, p_transport: r.transport,
            })
          } catch (err) {
            db.deliveries.length = before
            db.audit_log.length = auditBefore
            saveDb()
            throw new Error(`Delivery ${i + 1} (invoice ${r.invoice}): ${err.message}`)
          }
        })
        return args.p_rows.length
      }
      case 'product_list': {
        need('admin', 'operator', 'accountant')
        const hide = myRole() === 'operator'
        return [...db.products].sort((a, b) => a.name.localeCompare(b.name)).map(p => ({ ...p, cost: hide ? null : p.cost }))
      }
      case 'save_product': {
        need('admin')
        const name = (args.p_name || '').trim()
        if (!name || !(args.p_price > 0) || !(args.p_reorder >= 0)) throw new Error('Check the product details')
        if (db.products.some(p => p.name === name && p.id !== args.p_id)) throw new Error('A product with this name already exists')
        if (args.p_id == null) {
          const row = {
            id: nextId('products'), name, kind: args.p_kind, price: Number(args.p_price), reorder_level: Number(args.p_reorder),
            stock: args.p_kind === 'item' ? Number(args.p_opening_stock || 0) : 0, cost: Number(args.p_opening_cost || 0),
            active: args.p_active !== false,
          }
          if (!(row.stock >= 0 && row.cost >= 0)) throw new Error('Check the opening figures')
          db.products.push(row)
          logAudit('INSERT', 'products', null, row)
        } else {
          const p = db.products.find(x => x.id === args.p_id)
          if (!p) throw new Error('Product not found')
          const prev = { ...p }
          Object.assign(p, { name, price: Number(args.p_price), reorder_level: Number(args.p_reorder), active: args.p_active !== false })
          logAudit('UPDATE', 'products', prev, p)
        }
        return null
      }
      case 'add_purchase': {
        need('admin', 'accountant')
        const inv = (args.p_invoice || '').trim()
        if (args.p_date > todayStr) throw new Error('The purchase date is in the future')
        if (!db.products.some(p => p.id === args.p_product && p.kind === 'item')) throw new Error('Only stock items can be purchased')
        if (!inv || !(args.p_qty > 0) || !(args.p_unit_cost > 0)) throw new Error('Check the purchase details')
        if (db.product_purchases.some(x => x.supplier_id === args.p_supplier && x.invoice_no === inv && x.product_id === args.p_product)) {
          throw new Error('This product is already recorded on that invoice')
        }
        const row = {
          id: nextId('product_purchases'), product_id: args.p_product, supplier_id: args.p_supplier, bought_on: args.p_date,
          invoice_no: inv, qty: Number(args.p_qty), unit_cost: Number(args.p_unit_cost), status: 'waiting', created_by: uid(),
        }
        db.product_purchases.push(row)
        logAudit('INSERT', 'product_purchases', null, row)
        return null
      }
      case 'decide_purchase': {
        need('admin')
        const x = db.product_purchases.find(r => r.id === args.p_id && r.status === 'waiting')
        if (!x) throw new Error('This purchase was already decided')
        const prev = { ...x }
        if (args.p_approve) {
          const p = db.products.find(r => r.id === x.product_id)
          p.cost = (p.stock * p.cost + x.qty * x.unit_cost) / (p.stock + x.qty)
          p.stock += x.qty
        }
        Object.assign(x, { status: args.p_approve ? 'approved' : 'rejected', decided_by: uid(), decided_at: nowIso() })
        logAudit('UPDATE', 'product_purchases', prev, x)
        return null
      }
      case 'sell_product': {
        need('admin', 'operator')
        if (db.product_sales.some(s => s.id === args.p_id)) return null
        const d = db.days.find(x => x.closed_at == null)
        if (!d) throw new Error('Open the day before selling')
        const p = db.products.find(x => x.id === args.p_product && x.active)
        if (!p) throw new Error('Choose a product')
        const qty = Number(args.p_qty)
        if (!(qty > 0)) throw new Error('Enter the quantity')
        if (p.kind === 'item' && qty > p.stock) throw new Error(`Only ${p.stock} in stock`)
        const ref = args.p_method === 'cash' ? '' : (args.p_ref || '').trim()
        if (args.p_method !== 'cash' && !ref) throw new Error('Enter the payment reference')
        const row = {
          id: args.p_id, ref: 'P-' + String(db.product_sales.length + 1).padStart(6, '0'), product_id: p.id, day: d.day,
          created_at: nowIso(), operator_id: uid(), customer_name: (args.p_customer || '').trim() || 'Walk-in', qty,
          price: p.price, total: money(qty * p.price), unit_cost: p.cost, pay_method: args.p_method, pay_ref: ref,
          confirmed_at: null, reversed_at: null, reverse_reason: null,
        }
        db.product_sales.push(row)
        if (p.kind === 'item') p.stock -= qty
        logAudit('INSERT', 'product_sales', null, row)
        return null
      }
      case 'reverse_product_sale': {
        need('admin')
        const reason = (args.p_reason || '').trim()
        if (!reason) throw new Error('A reason is required')
        const openDay = db.days.find(d => d.closed_at == null)
        const s = db.product_sales.find(x => x.id === args.p_id && x.reversed_at == null && openDay && x.day === openDay.day)
        if (!s) throw new Error('Only a sale from the open day can be reversed, and only once')
        const prev = { ...s }
        Object.assign(s, { reversed_at: nowIso(), reversed_by: uid(), reverse_reason: reason })
        const p = db.products.find(x => x.id === s.product_id)
        if (p?.kind === 'item') p.stock += s.qty
        logAudit('UPDATE', 'product_sales', prev, s)
        return null
      }
      case 'confirm_product_payment': {
        need('admin', 'accountant')
        const s = db.product_sales.find(x => x.id === args.p_id && x.pay_method !== 'cash' && !x.confirmed_at && !x.reversed_at)
        if (!s) throw new Error('This payment cannot be confirmed')
        const prev = { ...s }
        Object.assign(s, { confirmed_at: nowIso(), confirmed_by: uid() })
        logAudit('UPDATE', 'product_sales', prev, s)
        return null
      }
      case 'adjust_product': {
        need('admin')
        const p = db.products.find(x => x.id === args.p_product && x.kind === 'item')
        const q = Number(args.p_qty)
        const reason = (args.p_reason || '').trim()
        if (!p || !q || !reason) throw new Error('Enter quantity and reason')
        if (p.stock + q < 0) throw new Error('Stock cannot go below zero')
        p.stock += q
        const row = { id: nextId('product_adjustments'), product_id: p.id, qty: q, reason, approved_by: uid(), created_at: nowIso() }
        db.product_adjustments.push(row)
        logAudit('INSERT', 'product_adjustments', null, row)
        return null
      }
      case 'add_delivery': {
        need('admin', 'accountant')
        if (args.p_date > todayStr) throw new Error('The delivery date is in the future')
        const inv = (args.p_invoice || '').trim()
        if (db.deliveries.some(d => d.supplier_id === Number(args.p_supplier) && d.invoice_no === inv)) {
          throw new Error('Duplicate invoice number for this supplier')
        }
        const row = {
          id: nextDeliveryId++,
          supplier_id: Number(args.p_supplier),
          delivered_on: args.p_date,
          invoice_no: inv,
          kg_invoiced: Number(args.p_kg_invoiced),
          kg_received: Number(args.p_kg_received),
          product_cost: Number(args.p_cost),
          transport_cost: Number(args.p_transport || 0),
          status: 'waiting',
          created_by: uid(),
          decided_by: null,
          decided_at: null,
        }
        db.deliveries.push(row)
        logAudit('INSERT', 'deliveries', null, row)
        return null
      }
      case 'decide_delivery': {
        need('admin')
        const x = db.deliveries.find(d => d.id === args.p_id && d.status === 'waiting')
        if (!x) throw new Error('This delivery was already decided')
        if (args.p_approve) {
          const s = db.settings[0]
          const prevS = { ...s }
          const onHand = Math.max(bookStock(), 0)
          s.avg_cost_per_kg = (onHand * Number(s.avg_cost_per_kg) + Number(x.product_cost) + Number(x.transport_cost)) / (onHand + Number(x.kg_received))
          logAudit('UPDATE', 'settings', prevS, s)
        }
        const prev = { ...x }
        x.status = args.p_approve ? 'approved' : 'rejected'
        x.decided_by = uid()
        x.decided_at = nowIso()
        logAudit('UPDATE', 'deliveries', prev, x)
        return null
      }
      case 'add_payment': {
        need('admin', 'accountant')
        const d = db.days.find(x => x.closed_at == null)
        if (args.p_from === 'cash' && !d) throw new Error('Open the day before paying out cash')
        const row = {
          id: nextPaymentId++,
          day: d ? d.day : todayStr,
          kind: args.p_kind,
          supplier_id: args.p_supplier ?? null,
          amount: Number(args.p_amount),
          paid_from: args.p_from,
          reference: (args.p_reference || '').trim(),
          created_by: uid(),
          created_at: nowIso(),
        }
        db.payments.push(row)
        logAudit('INSERT', 'payments', null, row)
        return null
      }
      case 'add_adjustment': {
        need('admin')
        const kgVal = Number(args.p_kg)
        const reason = (args.p_reason || '').trim()
        if (!kgVal || !reason) throw new Error('Enter quantity and reason')
        const row = {
          id: nextAdjustmentId++,
          day: todayStr,
          kg: kgVal,
          reason,
          approved_by: uid(),
          created_at: nowIso(),
        }
        db.adjustments.push(row)
        logAudit('INSERT', 'adjustments', null, row)
        return null
      }
      case 'close_day': {
        need('admin', 'operator')
        const s = db.settings[0]
        const d = db.days.find(x => x.closed_at == null)
        if (!d) throw new Error('No day is open')
        if (args.p_cash == null || Number(args.p_cash) < 0 || Number(args.p_test_kg || 0) < 0 || (args.p_measured_kg != null && Number(args.p_measured_kg) < 0)) {
          throw new Error('Check the figures entered')
        }
        if (args.p_measured_kg != null && !(args.p_note || '').trim()) {
          throw new Error('Say how the tank stock was measured')
        }
        const sold = db.sales
          .filter(x => x.day === d.day && x.reversed_at == null)
          .reduce((acc, x) => acc + Number(x.kg), 0)
        let used
        let gap = null
        if (s.has_totalizer) {
          if (args.p_meter == null || Number(args.p_meter) < Number(d.opening_meter)) {
            throw new Error('Check the closing dispenser reading')
          }
          used = Number(args.p_meter) - Number(d.previous_meter ?? d.opening_meter)
          gap = used - Number(args.p_test_kg || 0) - sold
        } else {
          used = sold + Number(args.p_test_kg || 0)
        }
        const stock = bookStock() + sold - used
        const cashSales = db.sales
          .filter(x => x.day === d.day && x.pay_method === 'cash' && x.reversed_at == null)
          .reduce((acc, x) => acc + Number(x.total), 0)
        const cashExp = db.expenses
          .filter(e => e.day === d.day && e.paid_from === 'cash' && e.status === 'approved')
          .reduce((acc, e) => acc + Number(e.amount), 0)
        const cashPay = db.payments
          .filter(p => p.day === d.day && p.paid_from === 'cash')
          .reduce((acc, p) => acc + Number(p.amount), 0)
        const cashFix = db.corrections
          .filter(c => c.day === d.day && c.money_moved)
          .reduce((acc, c) => acc + Number(c.cash_delta), 0)
        const cashGoods = productSalesIn(d.day, d.day)
          .filter(x => x.pay_method === 'cash')
          .reduce((acc, x) => acc + Number(x.total), 0)
        const cash = Number(d.opening_float) + cashSales + cashGoods - cashExp - cashPay + cashFix

        const prev = { ...d }
        d.closed_at = nowIso()
        d.closed_by = uid()
        d.closing_meter = s.has_totalizer ? Number(args.p_meter) : null
        d.test_kg = Number(args.p_test_kg || 0)
        d.cash_counted = Number(args.p_cash)
        d.measured_kg = args.p_measured_kg != null ? Number(args.p_measured_kg) : null
        d.measurement_note = (args.p_note || '').trim()
        d.used_kg = used
        d.unexplained_kg = gap
        d.cash_expected = cash
        d.expected_stock_kg = stock
        logAudit('UPDATE', 'days', prev, d)
        return null
      }
      case 'cashbook':
        return cashbook(args.p_from, args.p_to)
      case 'profit_loss':
        return profitLoss(args.p_from, args.p_to)
      case 'supplier_balances':
        return supplierBalances()
      case 'dashboard': {
        need('admin', 'accountant')
        const lastMeasuredDay = [...db.days]
          .filter(d => d.measured_kg != null)
          .sort((a, b) => b.day.localeCompare(a.day))[0]
        const last_measured = lastMeasuredDay
          ? {
              day: lastMeasuredDay.day,
              measured_kg: lastMeasuredDay.measured_kg,
              expected_stock_kg: lastMeasuredDay.expected_stock_kg,
              variance: Number(lastMeasuredDay.measured_kg) - Number(lastMeasuredDay.expected_stock_kg),
            }
          : null
        const supplier_owed = supplierBalances().reduce((acc, b) => acc + Number(b.balance), 0)
        const monthMap = new Map()
        for (const s of db.sales) {
          if (s.reversed_at != null) continue
          const m = s.day.slice(0, 7)
          monthMap.set(m, (monthMap.get(m) || 0) + Number(s.total))
        }
        for (const s of db.product_sales) {
          if (s.reversed_at != null) continue
          const m = s.day.slice(0, 7)
          monthMap.set(m, (monthMap.get(m) || 0) + Number(s.total))
        }
        for (const c of db.corrections) {
          const m = c.day.slice(0, 7)
          monthMap.set(m, (monthMap.get(m) || 0) + Number(c.total_delta))
        }
        const months = [...monthMap.entries()]
          .sort((a, b) => a[0].localeCompare(b[0]))
          .slice(-6)
          .map(([month, revenue]) => ({ month, revenue }))
        return {
          today: profitLoss(todayStr, todayStr),
          book_stock: bookStock(),
          last_measured,
          supplier_owed,
          months,
        }
      }
      default:
        throw new Error(`Unknown RPC: ${name}`)
    }
  }

  const pickCols = (row, cols) => {
    if (!cols || cols === '*') return { ...row }
    const keys = cols.split(',').map(c => c.trim()).filter(Boolean)
    const out = {}
    for (const k of keys) out[k] = row[k]
    return out
  }

  const makeQuery = (table) => {
    const state = { cols: '*', filters: [], sort: null, lim: null, rng: null }
    const builder = {
      select(cols = '*') { state.cols = cols; return builder },
      eq(col, val) { state.filters.push(r => r[col] === val); return builder },
      gte(col, val) { state.filters.push(r => r[col] >= val); return builder },
      lte(col, val) { state.filters.push(r => r[col] <= val); return builder },
      order(col, opts = {}) { state.sort = { col, ascending: opts.ascending !== false }; return builder },
      limit(n) { state.lim = n; return builder },
      range(from, to) { state.rng = [from, to]; return builder },
      then(resolve, reject) {
        try {
          syncDb()
          const role = myRole()
          let rows = [...(db[table] || [])]
          if (table === 'profiles') {
            rows = rows.filter(r => r.id === uid() || role === 'admin' || role === 'accountant')
          } else if (table === 'settings') {
            rows = role ? rows : []
          } else if (table === 'days') {
            rows = role === 'admin' || role === 'accountant' ? rows : []
          } else if (table === 'sales') {
            rows = role === 'admin' || role === 'accountant' ? rows : role === 'operator' ? rows.filter(r => r.operator_id === uid()) : []
          } else if (table === 'product_sales') {
            rows = role === 'admin' || role === 'accountant' ? rows : role === 'operator' ? rows.filter(r => r.operator_id === uid()) : []
          } else if (table === 'expenses') {
            rows = role === 'admin' || role === 'accountant' ? rows : role === 'operator' ? rows.filter(r => r.created_by === uid()) : []
          } else if (table === 'audit_log') {
            rows = role === 'admin' ? rows : []
          } else {
            rows = role === 'admin' || role === 'accountant' ? rows : []
          }

          for (const f of state.filters) rows = rows.filter(f)
          if (state.sort) {
            const { col, ascending } = state.sort
            rows.sort((a, b) => {
              const av = a[col], bv = b[col]
              if (av === bv) return 0
              const cmp = typeof av === 'number' && typeof bv === 'number'
                ? av - bv
                : String(av ?? '').localeCompare(String(bv ?? ''))
              return ascending ? cmp : -cmp
            })
          }
          if (state.rng) rows = rows.slice(state.rng[0], state.rng[1] + 1)
          if (state.lim != null) rows = rows.slice(0, state.lim)
          rows = rows.map(r => pickCols(r, state.cols))
          return Promise.resolve({ data: rows, error: null }).then(resolve, reject)
        } catch (e) {
          return Promise.resolve({ data: null, error: { message: e.message } }).then(resolve, reject)
        }
      },
    }
    return builder
  }

  return {
    auth: {
      async getSession() {
        return { data: { session: currentSession }, error: null }
      },
      onAuthStateChange(cb) {
        listeners.add(cb)
        return { data: { subscription: { unsubscribe: () => listeners.delete(cb) } } }
      },
      async signInWithPassword({ email }) {
        const lower = (email || '').toLowerCase()
        let userProfile = db.profiles.find(p => p.full_name.toLowerCase() === lower)
        if (!userProfile) {
          if (lower.includes('op')) userProfile = db.profiles.find(p => p.role === 'operator')
          else if (lower.includes('acc')) userProfile = db.profiles.find(p => p.role === 'accountant')
          else userProfile = db.profiles.find(p => p.role === 'admin') || db.profiles[0]
        }
        currentSession = { user: { id: userProfile.id, email: email || 'user@station.local' } }
        saveSession(currentSession)
        notify('SIGNED_IN', currentSession)
        return { data: { session: currentSession }, error: null }
      },
      async signOut() {
        currentSession = null
        saveSession(null)
        notify('SIGNED_OUT', null)
        return { error: null }
      },
    },
    from(table) {
      return makeQuery(table)
    },
    rpc(name, args) {
      let rng = null
      const builder = {
        range(from, to) { rng = [from, to]; return builder },
        then(resolve, reject) {
          try {
            syncDb()
            let data = runRpc(name, args)
            if (rng && Array.isArray(data)) data = data.slice(rng[0], rng[1] + 1)
            return Promise.resolve({ data, error: null }).then(resolve, reject)
          } catch (e) {
            return Promise.resolve({ data: null, error: { message: e.message } }).then(resolve, reject)
          }
        },
      }
      return builder
    },
  }
}

export const isDemo = !(url && key) && import.meta.env.VITE_DEMO_MODE === 'true'
export const supabase = url && key ? createClient(url, key) : isDemo ? createMockSupabase() : null
