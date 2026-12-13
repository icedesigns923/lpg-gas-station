import { useEffect, useState } from 'react'
import { supabase, isDemo } from './supabase'
import { naira, useLoad } from './lib'
import { Form, Field } from './ui'
import Sell from './screens/Sell'
import Products from './screens/Products'
import Close from './screens/Close'
import Expenses from './screens/Expenses'
import Purchases from './screens/Purchases'
import Dashboard from './screens/Dashboard'
import Accounts from './screens/Accounts'
import Admin from './screens/Admin'

const TABS = {
  operator: ['Sell', 'Products', 'Expenses', 'Close day'],
  accountant: ['Dashboard', 'Products', 'Accounts', 'Expenses', 'Purchases'],
  admin: ['Dashboard', 'Sell', 'Products', 'Expenses', 'Purchases', 'Accounts', 'Close day', 'Admin'],
}
const SCREENS = { Sell, Products, 'Close day': Close, Expenses, Purchases, Dashboard, Accounts, Admin }

const DemoBanner = () => isDemo
  ? <div className="demo" role="alert">DEMO. Records are saved only in this browser and can be lost. Do not enter real sales.</div>
  : null

export default function App() {
  return <><DemoBanner /><Gate /></>
}

function Gate() {
  const [session, setSession] = useState(undefined)
  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])
  if (!supabase) return <main><p className="card">Not connected. Copy .env.example to .env and add your Supabase details.</p></main>
  if (session === undefined) return <main>Loading…</main>
  if (!session) return (
    <main>
      <h1>Station manager</h1>
      <Form title="Sign in" button="Sign in" onSubmit={async f => {
        const { error } = await supabase.auth.signInWithPassword({ email: f.email, password: f.password })
        if (error) throw new Error(error.message)
      }}>
        <Field label="Email" name="email" type="email" autoComplete="username" required />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required />
      </Form>
    </main>
  )
  return <Station key={session.user.id} userId={session.user.id} />
}

function Station({ userId }) {
  const [tab, setTab] = useState(null)
  const [alertTick, setAlertTick] = useState(0)
  const [pendingExpenses, setPendingExpenses] = useState([])
  const me = useLoad(async () => {
    const p = await supabase.from('profiles').select('*').eq('id', userId)
    if (p.error) throw new Error(p.error.message)
    const profile = p.data[0]
    if (!profile?.active) return { profile }
    const s = await supabase.from('settings').select('id,station_name,price_per_kg,has_totalizer,stock_tolerance_kg,reorder_level_kg,reorder_qty_kg')
    if (s.error) throw new Error(s.error.message)
    return { profile, settings: s.data[0] }
  })

  const role = me.data?.profile?.role
  useEffect(() => {
    if (role !== 'admin') return
    let live = true
    const loadAlerts = async () => {
      const { data } = await supabase.from('expenses').select('*').eq('status', 'waiting').order('id', { ascending: false })
      if (live && Array.isArray(data)) setPendingExpenses(data)
    }
    loadAlerts()
    const onChange = () => setAlertTick(x => x + 1)
    window.addEventListener('storage', onChange)
    window.addEventListener('lpg-db-change', onChange)
    return () => {
      live = false
      window.removeEventListener('storage', onChange)
      window.removeEventListener('lpg-db-change', onChange)
    }
  }, [role, alertTick, tab])

  const signOut = <button type="button" className="small noprint" onClick={() => supabase.auth.signOut()}>Sign out</button>
  if (me.error) return <main><p className="bad">{me.error}</p>{signOut}</main>
  if (!me.data) return <main>Loading…</main>
  const { profile, settings } = me.data
  if (!settings) return <main><p className="card">Your account is not active yet. Ask the administrator.</p>{signOut}</main>
  const tabs = TABS[profile.role]
  const current = tabs.includes(tab) ? tab : tabs[0]
  const Screen = SCREENS[current]
  const reloadAlerts = () => setAlertTick(x => x + 1)

  return (
    <main>
      <header><div><h1>{settings.station_name}</h1><span className="mute">{profile.full_name} · {profile.role}</span></div>{signOut}</header>
      <nav className="noprint">
        {tabs.map(t => (
          <button key={t} aria-current={t === current ? 'page' : undefined} onClick={() => setTab(t)}>
            {t}
            {t === 'Admin' && pendingExpenses.length > 0 && <span className="count">{pendingExpenses.length}</span>}
          </button>
        ))}
      </nav>
      {profile.role === 'admin' && pendingExpenses.length > 0 && current !== 'Admin' && (
        <div className="notice noprint" role="status">
          <div>
            <strong>Expense notification:</strong> {pendingExpenses.length} expense{pendingExpenses.length === 1 ? '' : 's'} waiting for approval ({pendingExpenses[0].description} · {naira(pendingExpenses[0].amount)}{pendingExpenses.length > 1 ? ` +${pendingExpenses.length - 1} more` : ''})
          </div>
          <button type="button" className="pri small" onClick={() => setTab('Admin')}>Approve in Admin</button>
        </div>
      )}
      <Screen key={current} profile={profile} settings={settings} reloadSettings={me.reload} reloadAlerts={reloadAlerts} goToAdmin={() => setTab('Admin')} />
    </main>
  )
}
