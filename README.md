# Station manager (release 1)

Website for an LPG refilling station: sales and receipts, opening and closing the day, expenses,
deliveries and suppliers, cashbook, profit and loss, dashboard, staff roles and an activity log.

## Set up (about an hour)

**1. Database (supabase.com)**
1. Create a project. Choose a strong database password and keep it safe.
2. Open the SQL editor, run all of `supabase/schema.sql` once, then `supabase/002_reorder.sql` and `supabase/003_products.sql`, in that order, once each.
3. In the Authentication settings, **turn off new user sign-ups** and set a minimum password length of 12.
4. In Authentication > Users, add yourself with an email and password.
5. In the SQL editor, make yourself administrator (use your email):
   `update profiles set role = 'admin', active = true where full_name = 'you@example.com';`
6. Copy the Project URL and the **anon / publishable** key. Never put the `service_role` or secret key in the website.

**2. Try it on your computer** (needs Node.js 22 or newer)

    cp .env.example .env      # then paste in the URL and key
    npm install
    npm run dev

**3. Put it online**
Upload the folder to a private GitHub repository, then import it into Vercel, Netlify or Cloudflare Pages.
Build command `npm run build`, output folder `dist`, and add the two `VITE_...` values as environment variables.
Check the host's terms: some free plans do not allow business use.

**4. First use**
1. Settings: station name, price per kg, opening stock, its cost per kg, bank balance.
   Enter these before the first day is opened.
2. Add each staff member in Supabase, then switch them on in Settings and give them a role.

## Daily routine
1. Operator opens the day (cash at the station, and dispenser reading if you use it).
2. Sales are recorded as they happen.
3. Operator counts cash and stock and closes the day. They are not shown the expected figures.
4. Administrator reviews Accounts and confirms POS and transfer payments against statements.

Close every day. Until a day is closed, new sales stay under that day's date.

## Stock purchases
On Purchases, add a supplier, then set their cost per kg, record or upload deliveries, and set the reorder level.
An administrator approves each delivery before it counts as stock.

## Products and services
Add cylinders, regulators, hoses or services on Products. Buy stock on Purchases; it counts after approval.
Sell them on Sell while the day is open. A product sale can only be reversed while its day is open.

## Fixing a wrong sale
Sales are never edited or deleted. While the day is open, the administrator reverses the sale and records it again.
After closing, the administrator uses **Correct**: the original and its closing report stay as they were,
and the difference is booked on the day of the correction.

## Demo mode
`npm run dev` (including an editor preview) shows a demo when no Supabase keys are set. It has a DEMO banner,
accepts any password and keeps records only in that browser. A site built with `npm run build` never does this
unless someone sets `VITE_DEMO_MODE=true` on the host. Do not set it on your real site.

## The two things still to check at the station
- **Dispenser:** if it has a running total that never resets, choose "Yes" in Settings (between days).
  The app then reports gas that passed the meter without a sale.
- **Tank:** enter measured stock only from a calibrated method. Never convert a percentage by guesswork.
  Without a measurement the app shows recorded stock only, and cannot detect losses from the tank.

## Not in this release
- **Correcting an approved expense, delivery or supplier payment, or a wrong deposit.** Check before saving.
- Working without internet
- Purchase orders, bank statement import, two-step sign-in
- Customer database, marketing, staff attendance, compliance register, AI assistant
- Weekly, supplier performance and customer reports

## Before relying on it
- Run it beside the notebook for at least a month and explain every difference.
- Turn on backups (a paid Supabase plan) and try restoring one.
- Ask a developer to review security, and an accountant to check the profit and tax treatment.

## Tests
`sh tests/run.sh` checks the money, stock and permission rules on a local PostgreSQL.
It creates and drops a database called `lpg_test`. Never point it at your live database.
