import { useState } from 'react'
import { supabase } from '../supabase'
import { rpc, all, useLoad, naira } from '../lib'
import { Form, Field, Num, Select, Table } from '../ui'

const blank = v => (v === '' ? null : Number(v))

export default function Admin({ settings, reloadSettings, reloadAlerts }) {
  const users = useLoad(() => all(() => supabase.from('profiles').select('*').order('full_name')))
  const pending = useLoad(() => all(() => supabase.from('expenses').select('*').eq('status', 'waiting').order('id', { ascending: false })))
  const log = useLoad(async () => {
    const { data, error } = await supabase.from('audit_log').select('*').order('id', { ascending: false }).limit(100)
    if (error) throw new Error(error.message)
    return data
  })
  const [busyId, setBusyId] = useState(null)
  const [decideError, setDecideError] = useState('')

  const who = id => users.data?.find(u => u.id === id)?.full_name || 'system'

  const decideExpense = async (id, approve) => {
    setBusyId(id)
    setDecideError('')
    try {
      await rpc('decide_expense', { p_id: id, p_approve: approve })
      pending.reload()
      log.reload()
      reloadAlerts?.()
    } catch (err) {
      setDecideError(err.message)
    }
    setBusyId(null)
  }

  return (
    <>
      <section className="card">
        <div className="split">
          <h2>Expense approvals ({pending.data?.length || 0})</h2>
          {pending.data?.length > 0 && <span className="bad">Waiting for admin decision</span>}
        </div>
        {pending.error && <p className="bad">{pending.error}</p>}
        {decideError && <p className="bad" role="alert">{decideError}</p>}
        <Table
          empty="No expenses waiting for approval."
          head={['Recorded', 'Requested by', 'For', 'Type', 'From', 'Amount', 'Decision']}
          rows={(pending.data || []).map(e => [
            e.created_at.slice(0, 10),
            who(e.created_by),
            e.description,
            e.category,
            e.paid_from,
            naira(e.amount),
            <span className="pair">
              <button type="button" className="pri" disabled={busyId === e.id} onClick={() => decideExpense(e.id, true)}>
                {busyId === e.id ? 'Saving…' : 'Approve'}
              </button>
              <button type="button" className="danger" disabled={busyId === e.id} onClick={() => decideExpense(e.id, false)}>
                Reject
              </button>
            </span>,
          ])}
        />
      </section>

      <Form key={JSON.stringify(settings)} title="Station settings" button="Save settings" onSubmit={async f => {
        await rpc('save_settings', {
          p_name: f.name, p_price: Number(f.price), p_totalizer: f.totalizer === 'yes', p_tolerance: Number(f.tolerance),
          p_opening_stock: blank(f.stock), p_opening_cost: blank(f.cost), p_opening_bank: blank(f.bank),
        })
        reloadSettings()
      }}>
        <Field label="Station name" name="name" defaultValue={settings.station_name} required />
        <Num label="Selling price per kg (₦)" name="price" defaultValue={settings.price_per_kg} required />
        <Select label="Does the dispenser show a running total that never resets?" name="totalizer"
          defaultValue={settings.has_totalizer ? 'yes' : 'no'} options={[['no', 'No, or not sure'], ['yes', 'Yes']]} />
        <Num label="Allowed stock variance (kg)" name="tolerance" defaultValue={settings.stock_tolerance_kg} required />
        <p className="mute">Opening figures. Enter them once, before the first day is opened. Blank keeps the current figure. Changes after the first day are ignored.</p>
        <div className="row">
          <Num label="Gas in tank (kg)" name="stock" />
          <Num label="Cost of that gas per kg (₦)" name="cost" />
          <Num label="Bank balance (₦)" name="bank" />
        </div>
      </Form>
      <section className="card">
        <h2>Staff</h2>
        <p className="mute">Add a person in Supabase (Authentication, then Users). They appear here as inactive until you switch them on.</p>
      </section>
      {users.data?.map(u => (
        <Form key={u.id + u.role + u.active} button="Save" onSubmit={async f => {
          await rpc('set_user', { p_id: u.id, p_name: f.name, p_role: f.role, p_active: f.active === 'yes' }); users.reload()
        }}>
          <div className="row">
            <Field label="Name" name="name" defaultValue={u.full_name} required />
            <Select label="Role" name="role" defaultValue={u.role} options={[['operator', 'Sales operator'], ['accountant', 'Accountant'], ['admin', 'Administrator']]} />
            <Select label="Can sign in" name="active" defaultValue={u.active ? 'yes' : 'no'} options={[['yes', 'Yes'], ['no', 'No']]} />
          </div>
        </Form>
      ))}
      <section className="card">
        <h2>Activity log (latest 100)</h2>
        <Table head={['When', 'Who', 'Action', 'Record']} rows={(log.data || []).map(l => [
          new Date(l.at).toLocaleString('en-GB', { timeZone: 'Africa/Lagos' }), who(l.actor), `${l.action} ${l.table_name}`,
          <details><summary>View</summary><pre>{JSON.stringify({ before: l.old_row, after: l.new_row }, null, 1)}</pre></details>])} />
      </section>
    </>
  )
}
