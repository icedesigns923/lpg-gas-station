import { rpc, useLoad } from '../lib'
import { Form, Field, Num } from '../ui'
import { OpenDay } from './Sell'

export default function Close({ settings }) {
  const day = useLoad(async () => ({ d: await rpc('current_day') }))
  if (day.error) return <p className="bad">{day.error}</p>
  if (!day.data) return <p>Loading…</p>
  const d = day.data.d
  if (!d) return <><p className="card">No day is open.</p><OpenDay settings={settings} done={day.reload} /></>
  return (
    <Form title={`Close ${d.day}`} button="Submit closing" onSubmit={async f => {
      if (!confirm('Submit the closing? It cannot be changed afterwards.')) throw new Error('Not submitted')
      await rpc('close_day', {
        p_cash: Number(f.cash), p_meter: settings.has_totalizer ? Number(f.meter) : null, p_test_kg: Number(f.test || 0),
        p_measured_kg: f.measured ? Number(f.measured) : null, p_note: f.note,
      })
      day.reload()
    }}>
      {settings.has_totalizer && <Num label={`Closing dispenser reading (kg). Opening was ${d.opening_meter}`} name="meter" required />}
      <Num label="Test or purge gas today (kg)" name="test" />
      <Num label="Cash counted at the station (₦)" name="cash" required />
      <Num label="Measured tank stock (kg). Leave blank if you have no calibrated way to measure it" name="measured" />
      <Field label="How it was measured (needed if you entered stock)" name="note" placeholder="e.g. tank calibration chart, reading 46%" />
    </Form>
  )
}
