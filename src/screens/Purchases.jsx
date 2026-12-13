import { supabase } from '../supabase'
import { rpc, all, useLoad, naira, kg, today } from '../lib'
import { Form, Field, Num, Select, Table, Act } from '../ui'

export default function Purchases({ profile }) {
  const data = useLoad(async () => ({
    suppliers: await rpc('supplier_balances'),
    deliveries: await all(() => supabase.from('deliveries').select('*').order('id', { ascending: false })),
  }))
  if (data.error) return <p className="bad">{data.error}</p>
  if (!data.data) return <p>Loading…</p>
  const { suppliers, deliveries } = data.data
  const options = suppliers.map(s => [s.id, s.name])
  const name = id => suppliers.find(s => s.id === id)?.name
  const after = p => async f => { await p(f); data.reload() }

  return (
    <>
      <section className="card">
        <h2>Supplier balances</h2>
        <Table head={['Supplier', 'We owe']} rows={suppliers.map(s => [s.name, naira(s.balance)])} />
      </section>
      <section className="card">
        <h2>Deliveries</h2>
        <Table head={['Date', 'Supplier', 'Invoice', 'Invoiced', 'Received', 'Landed cost per kg', 'Status']}
          rows={deliveries.map(d => [d.delivered_on, name(d.supplier_id), d.invoice_no, kg(d.kg_invoiced),
            <span className={Number(d.kg_received) < Number(d.kg_invoiced) ? 'bad' : ''}>{kg(d.kg_received)}</span>,
            naira((Number(d.product_cost) + Number(d.transport_cost)) / Number(d.kg_received)),
            d.status === 'waiting' && profile.role === 'admin'
              ? <span className="pair">
                  <Act done={data.reload} run={() => rpc('decide_delivery', { p_id: d.id, p_approve: true })}>Approve</Act>
                  <Act done={data.reload} run={() => rpc('decide_delivery', { p_id: d.id, p_approve: false })}>Reject</Act>
                </span>
              : d.status])} />
      </section>
      {suppliers.length > 0 && <>
        <Form title="Record a delivery" button="Send for approval" onSubmit={after(f => rpc('add_delivery', {
          p_supplier: Number(f.supplier), p_date: f.date, p_invoice: f.invoice, p_kg_invoiced: Number(f.invoiced),
          p_kg_received: Number(f.received), p_cost: Number(f.cost), p_transport: Number(f.transport || 0) }))}>
          <div className="row">
            <Select label="Supplier" name="supplier" options={options} />
            <Field label="Delivery date" name="date" type="date" defaultValue={today()} max={today()} required />
            <Field label="Invoice number" name="invoice" required />
            <Num label="Kg on invoice" name="invoiced" required />
            <Num label="Kg actually received" name="received" required />
            <Num label="Gas cost on invoice (₦)" name="cost" required />
            <Num label="Transport cost owed (₦)" name="transport" />
          </div>
        </Form>
        <Form title="Pay a supplier" button="Record payment" onSubmit={after(f => rpc('add_payment', {
          p_kind: 'supplier', p_supplier: Number(f.supplier), p_amount: Number(f.amount), p_from: f.from, p_reference: f.ref }))}>
          <div className="row">
            <Select label="Supplier" name="supplier" options={options} />
            <Num label="Amount (₦)" name="amount" required />
            <Select label="Paid from" name="from" options={[['bank', 'Bank'], ['cash', 'Station cash']]} />
            <Field label="Payment reference" name="ref" required />
          </div>
        </Form>
      </>}
      <Form title="Add a supplier" button="Add supplier" onSubmit={after(f => rpc('add_supplier', {
        p_name: f.name, p_phone: f.phone, p_opening_balance: Number(f.owed || 0) }))}>
        <div className="row">
          <Field label="Name" name="name" required />
          <Field label="Phone" name="phone" />
          <Num label="Already owed to them (₦)" name="owed" />
        </div>
      </Form>
    </>
  )
}
