import { supabase } from '../supabase'
import { rpc, all, useLoad, naira } from '../lib'
import { Form, Field, Num, Select, Table } from '../ui'

export default function Expenses({ profile, reloadAlerts, goToAdmin }) {
  const list = useLoad(() => all(() => supabase.from('expenses').select('*').order('id', { ascending: false })))
  return (
    <>
      <Form title="New expense" button="Send for approval" okMessage="Sent to admin for approval" onSubmit={async f => {
        await rpc('add_expense', { p_description: f.what, p_category: f.category, p_amount: Number(f.amount), p_from: f.from })
        list.reload()
        reloadAlerts?.()
      }}>
        <Field label="What was it for" name="what" required />
        <div className="row">
          <Select label="Type" name="category" options={['Diesel', 'Wages', 'Repairs', 'Transport', 'Licences', 'Other'].map(x => [x, x])} />
          <Num label="Amount (₦)" name="amount" required />
          <Select label="Paid from" name="from" options={[['cash', 'Station cash'], ['bank', 'Bank']]} />
        </div>
        <p className="mute">Pay the money after the administrator approves it.</p>
      </Form>
      <section className="card">
        <h2>Expenses</h2>
        {list.error && <p className="bad">{list.error}</p>}
        <Table head={['Recorded', 'For', 'Type', 'Amount', 'From', 'Status']}
          rows={(list.data || []).map(e => [
            e.created_at.slice(0, 10),
            e.description,
            e.category,
            naira(e.amount),
            e.paid_from,
            e.status === 'waiting'
              ? (
                <span className="pair">
                  <span className="bad">Waiting approval</span>
                  {profile.role === 'admin' && goToAdmin && (
                    <button type="button" className="pri" onClick={goToAdmin}>Review in Admin</button>
                  )}
                </span>
              )
              : <span className={e.status === 'approved' ? 'ok' : 'bad'}>{e.status}</span>,
          ])} />
      </section>
    </>
  )
}
