import { supabase } from '../supabase'
import { rpc, all, useLoad, naira } from '../lib'
import { Form, Field, Num, Select, Table, Act } from '../ui'

export default function Expenses({ profile }) {
  const list = useLoad(() => all(() => supabase.from('expenses').select('*').order('id', { ascending: false })))
  return (
    <>
      <Form title="New expense" button="Send for approval" onSubmit={async f => {
        await rpc('add_expense', { p_description: f.what, p_category: f.category, p_amount: Number(f.amount), p_from: f.from })
        list.reload()
      }}>
        <Field label="What was it for" name="what" required />
        <div className="row">
          <Select label="Type" name="category" options={['Diesel', 'Wages', 'Repairs', 'Transport', 'Licences', 'Other'].map(x => [x, x])} />
          <Num label="Amount (₦)" name="amount" required />
          <Select label="Paid from" name="from" options={[['cash', 'Station cash'], ['bank', 'Bank']]} />
        </div>
        <p className="mute">Pay the money after it is approved.</p>
      </Form>
      <section className="card">
        <h2>Expenses</h2>
        {list.error && <p className="bad">{list.error}</p>}
        <Table head={['Recorded', 'For', 'Type', 'Amount', 'From', 'Status']}
          rows={(list.data || []).map(e => [e.created_at.slice(0, 10), e.description, e.category, naira(e.amount), e.paid_from,
            e.status === 'waiting' && profile.role === 'admin'
              ? <span className="pair">
                  <Act done={list.reload} run={() => rpc('decide_expense', { p_id: e.id, p_approve: true })}>Approve</Act>
                  <Act done={list.reload} run={() => rpc('decide_expense', { p_id: e.id, p_approve: false })}>Reject</Act>
                </span>
              : e.status])} />
      </section>
    </>
  )
}
