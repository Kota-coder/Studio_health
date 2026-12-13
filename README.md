# Seva

Hospital and patient care management: patient registration with ID-card scanning, care notes
and tests, departments and care teams, billing and payments, doctor and referral fees, a
financial dashboard, a duty roster with attendance, and staff management. It works in a desktop
browser and on phones, where it can be installed like an app.

Each hospital runs **its own copy**: its own Supabase project (database, logins, files) and its
own web address, all built from this repository. Nothing is shared between hospitals.

**Contents:** [Going live](#going-live-with-a-hospital) ·
[More hospitals and updates](#more-hospitals-and-updates) · [Features](#features) ·
[Online payments](#online-payment-providers-future) · [Performance and data use](#performance-and-data-use) ·
[Security and compliance](#security-and-compliance) · [Sample data](#sample-data) ·
[Development](#development)

## Going live with a hospital

About an hour. Expected cost at small volumes (around 10 new patients a day): about
**$45/month** for the first hospital (Supabase Pro $25, which includes the first database, plus
Vercel Pro about $20) and about **$10/month** for each further hospital. Check current prices.

1. **Supabase** (supabase.com): an organization on the **Pro** plan, and a project for the
   hospital in region **South Asia (Mumbai)**.
   - **Database:** open *SQL Editor*, paste the whole of
     `supabase/migrations/20261016000000_seva_schema.sql` (on GitHub: *Raw*, then Ctrl+A, Ctrl+C),
     make sure nothing is highlighted, and *Run*. It should say "Success". It is safe to run
     again, including after an attempt that stopped half way. (Or use `npm run migrate:hospitals`,
     below.)
   - **Authentication → Sign In / Providers:** keep Email on and **turn off "Allow new users to
     sign up"** (staff are invited from the app).
   - **Authentication → SMTP:** add an email service (e.g. Brevo or Resend); Supabase's built-in
     sender only allows a few emails an hour.
   - **Authentication → Emails → Templates** (recommended):
     - *Invite user:* `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=invite&next=/set-password`
     - *Reset password:* `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/set-password`
   - **Project Settings → JWT Keys:** use the asymmetric signing keys (the default for new
     projects), so page loads check logins without calling Supabase.
2. **The first Super Admin:** *Authentication → Users → Add user → Create new user* (tick
   *Auto Confirm User*), then in the SQL Editor:
   ```sql
   insert into public.staff (auth_user_id, name, email, phone_number, role)
   select id, 'Your Name', email, '9999999999', 'Super Admin'
   from auth.users where email = 'you@example.com';
   ```
3. **Vercel** (vercel.com, **Pro** plan): *Add New → Project*, import this repository (branch
   `main`), and add the environment variables from `.env.example`:

   | Variable | Where |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase → Project Settings → API |
   | `SUPABASE_SERVICE_ROLE_KEY` | same place; secret, server only |
   | `ANTHROPIC_API_KEY` or `GOOGLE_GENAI_API_KEY` | console.anthropic.com or aistudio.google.com/apikey: AI Assist (reading ID cards, prescriptions and lab reports; case summaries). Set one; give each hospital its own key so one hospital's usage cannot use up another's |

   Deploy, then add the hospital's web address under *Settings → Domains*. `vercel.json` already
   runs the app's server code in Mumbai (`bom1`), next to the database.
4. **Connect them:** Supabase *Authentication → URL Configuration*: *Site URL* = the web address,
   and add `https://<address>/**` to *Redirect URLs*.
5. **In the app**, as the Super Admin: **Setup → Hospital Profile** (name, logo,
   colour, contact details, and which menus to show), then check **Payment Methods** and **Departments**, and invite staff
   from **Staff Management**. Don't load sample data on a live hospital.

## More hospitals and updates

**Another hospital:** repeat *Going live* with a new Supabase project (same organization) and a
new Vercel project from the same repository with that hospital's keys and address. No code
changes.

**Switching between hospitals (Super Admin):** in each hospital, open **Setup → Hospital Profile →
Other hospitals** and add the other hospitals' names and web addresses. They then appear under
**Switch hospital** at the bottom of the menu, only for the Super Admin. Switching opens the other
hospital's own address; sign in there once with that hospital's login (the browser keeps both
logins, so after that switching is one click). The hospitals still share nothing: the list only
holds links.

### Releasing to the hospitals

Every hospital runs the same code with its own database. An update is tried on a **staging
hospital** first, then released to all the real hospitals together, database first.

```
pull request → main ──► staging app (Vercel) + staging database (automatic)
                 │          try it here
                 ▼
   Actions → "Release to all hospitals" ──► 1. every hospital's database is updated
                                             2. the `production` branch moves to this commit
                                             3. Vercel deploys `production` to every hospital
```

**Day to day**

1. Merge your pull request into `main`. The **Check** workflow must pass (type-check and build).
   The staging app redeploys by itself, and if the change touches `supabase/migrations`, the
   staging database is updated too (**Update staging database**).
2. Try it on staging.
3. Open **Actions → Release to all hospitals → Run workflow** (from `main`). The first time for a
   release, leave **Only show what would change** ticked: it lists what would run on every
   hospital and changes nothing. Then run it again with the box unticked. Databases are updated
   first. If any hospital fails, the release stops there, so no hospital gets code that its
   database can't run; fix it and run again (every script is safe to repeat). Only then does
   `production` move, and Vercel deploys it to every hospital.
4. To undo a release, revert the change on `main`, try it on staging and release again. Database
   changes only add things, so they can stay. For something urgent, Vercel's **Instant Rollback**
   (project → Deployments → the earlier one → Promote) puts the previous version back at once.

Keep database changes **additive** (new columns, tables and functions; don't rename or delete) so
a hospital that is a step behind keeps working while a release is in progress.

**One-time setup**

*The staging hospital*

1. **Supabase:** create a new project (e.g. "Seva Staging", same region) and note its session
   pooler connection string (Project Settings → Database). Follow *Going live* above for it: run the
   schema (or `npm run migrate:hospitals` with a `hospitals.json` that lists only staging), add a
   Super Admin, then load **Setup → Sample Data** so there is something to try.
2. **Vercel:** add a new project from this repository, named e.g. `seva-staging`, with the staging
   Supabase keys (and the AI key). Leave its **Production Branch** as `main`.

*The real hospitals*

3. In **each hospital's Vercel project → Settings → Git → Production Branch**, enter
   `production` and save. From then on a merge to `main` only makes a preview there, and the
   hospital changes only when you release. (The `production` branch already exists.)

*GitHub (Settings → Environments)*

4. Create an environment **staging** with the secret `STAGING_DATABASE_URL` (the staging
   connection string).
5. Create an environment **production** with the secret `HOSPITALS_JSON`: paste the whole content
   of your `hospitals.json` (see `hospitals.example.json`: each hospital's name and database URL).
   If your GitHub plan offers it, add yourself under **Required reviewers**, so every release waits
   for your approval. Add a hospital to this secret when you add the hospital.
6. Recommended: Settings → Branches → a rule for `main` that requires the **Check** workflow and a
   pull request, and a rule for `production` that stops anyone pushing to it directly (the release
   workflow moves it).

You can still update databases by hand with `npm run migrate:hospitals` (see above).

**A new real hospital** also needs: its Supabase project and Vercel project (*Going live*), the
Vercel **Production Branch** set to `production`, and an entry in the `HOSPITALS_JSON` secret.

## Features

The menu is grouped into **Patients**, **Money**, **Pharmacy & Stock**, **Staff** and **Setup**,
and shows each person only the screens their role may open (`src/config/permissions.ts`); the
database enforces the same rules with row level security.

- **Home dashboard by role:** "today at a glance" tiles show only what the person's role may see,
  worked out by the database (`home_summary()`, one ~1 KB call): patients in care and critical
  ones (doctors and nurses also see *their* patients, and start on "My Patients"), their duty and
  next shift, bills today and unpaid (billing roles), money in and out (finance roles), fees owed
  (Super Admin, Admin, Accounts), a doctor's own pending fees, stock needing a refill, and lab
  requests (a lab technician sees theirs and the queue first, and starts on those patients).
- **English / తెలుగు:** the EN/తె switch in the header (also on the login page) changes the menu,
  page titles, main buttons, statuses and the dashboard tiles to Telugu; details stay in English.
  The choice is saved to the person's profile, so it follows them to any device. The Telugu text
  is only downloaded when Telugu is chosen, and the device's own Telugu font is used. Translations are in `src/lib/i18n/te/` (one file per
  area); have a Telugu-speaking colleague review them.

- **Patients:** registration (with consent capture and ID-card scanning), care notes with
  treatment templates, tests, attachments, conditions, and a printable **Treatment Summary** on
  the hospital's letterhead.
- **The patient page is the centre of the treatment.** Its header shows the condition, age,
  and allergies (in red, or "Allergies not recorded"), with quick actions: Add Care Note,
  Request Test, New Bill and Treatment Summary. Its tabs:
  **Overview** (day in care, care team, tests and medicines still waiting, unpaid bills, the
  latest results with values outside the normal range, the latest care note, the patient's
  details, **Medical History**: allergies, long-term conditions, past illnesses and operations,
  family history and medicines taken at home, and the care team);
  **History** (one timeline of everything: admission, notes, tests requested and their results,
  medicines sent and given, bills and payments, and changes to the record, filterable by kind);
  **Care Notes**; **Tests & Results** (requests, results, and a table of each test's results over
  time); **Medicines**; and **Bills**. Links can open a tab directly (`?tab=tests`).
- **Lab requests** (Patients → Lab Requests): on a patient's page, **Request Test** sends a test
  to the lab: routine or urgent, either to the lab queue (the next available technician takes it)
  or to a particular **Lab Technician**, with who is on duty now and how busy each one is. The
  request shows on the patient's page and dashboard card until its result is recorded. Lab
  technicians see **Assigned to me**, **Waiting in queue**, all open and done today, can search by
  patient name or number, **Take** a request, and **Record result** on the patient's page, which
  completes it. With Billing on, completing it bills the test at its catalog price as **Unpaid**;
  the technician (or the front desk) then uses **Collect payment** (on the test, or under Done
  today) to mark it paid, which prints the receipt. A test is never billed twice: once billed it
  shows its bill instead of "Bill Test". Their dashboard starts on the patients with their
  requests or waiting ones.
- **My Profile** (click your name in the menu): every signed-in person can update their own name
  and phone number, language and password. Email, role, hire date and pay are shown but changed
  only by the people who manage staff; the database lets people change only their own record.
- **Who can see what** (Setup → Hospital Profile): tick which roles may open each page, for
  example to keep billing, payments and the financial dashboard away from doctors and nurses
  (one button does exactly that). People without access don't see the page in their menu or
  open it, and for billing, payments, the financial dashboard and inventory the database also
  refuses to show them the bills, payments and stock entries, so the data is hidden, not just
  the page. Lab technicians, pharmacists and billing staff keep the bill access their work needs
  (departments below). The Super Admin always sees everything.
- **Departments and responsibilities** (Setup → Hospital Profile): each kind of work belongs to
  a department, and the hospital chooses which roles do it:
  **Clinical** (request tests, prescribe medicines for the pharmacy: Doctor, Nurse, Admin),
  **Laboratory** (carry out tests and record results, which bills them: Lab Technician),
  **Pharmacy** (dispense medicines, which bills them, and take payment for pharmacy bills:
  Pharmacist) and **Billing & Payments** (take payment for consultations, procedures and tests:
  Receptionist, Accounts, Admin). The Super Admin can always step in. Anyone can still raise a
  bill, but only the department responsible can mark it paid, partly paid or cancelled; the
  others save it as Unpaid. The database enforces all of it (`responsible()`), and the menu
  follows it (e.g. whoever takes payments can open Billing). With Lab Requests or Pharmacy
  Orders off, staff record tests and bill medicines directly, as before.
- **Medicines on the patient page:** a Medicines card lists everything prescribed for the
  patient, newest first, with the dosage, notes, who prescribed it and when, and whether the
  pharmacy has given it (waiting, given × quantity).
- **Test templates** (Setup → Medical Tests): each test has its price and its own result
  template, set up like care note templates: the parameters the lab fills in (number, short or
  long text, or a choice), with a unit and normal range for numbers. Results outside the range
  are marked High or Low on the form, on the patient page and in the Treatment Summary. Each
  result keeps a copy of the template it was recorded with. Known tests (ECG, X-Ray, Blood Panel)
  start from a built-in template you can change.
- **Pharmacy orders** (Pharmacy & Stock → Pharmacy Orders): medicines added to a care note are
  sent to the pharmacy (or later with **Send to Pharmacy** on the note). The **Pharmacist** sees
  what is waiting (also on their dashboard), opens **Dispense**, sets how much of each medicine
  is given, with the stock on hand and prices, and confirms: that makes the pharmacy bill
  (Unpaid), takes the medicines out of stock, and offers **Collect payment** straight away.
  Each care note shows where its medicines stand (waiting, dispensed, bill and its status).
- **Departments and care teams** (Staff → Departments): each department's doctors
  and nurses and a default doctor fee per case. On a patient, choose the department, attending
  doctor and nurse; the dashboard filters by department or "My Patients".
- **Doctor fees:** set per case (Super Admin, Admin, Accounts) and paid through
  **Payments → Doctor Fee**.
- **Referral fees** (paid by the hospital, never billed to the patient): a fixed amount or a %
  per type of procedure billed, defaulting from the referring doctor; paid through
  **Payments → Referral/CC**.
- **Billing and payments:** filter by period, status/type, payment method and who processed it,
  with totals per method and CSV export. **Payment Methods** (Super Admin) are managed in
  Setup; renaming one renames it on existing records. Every bill and payment records
  who processed it; only the Super Admin can record or change it to someone else.
- **Discount on the whole bill:** on the Billing form choose a discount as a percentage or an
  amount, with an optional reason (senior citizen, staff, package). The patient sees one discount
  on the bill. Behind it, the discount is shared over the lines in proportion to what each costs
  (to the paisa; the parts always add up exactly), and each line keeps its share
  (`items[].discountAmount`) and its total after it. So reports and **referral fees**, which work
  from each line's total, see what was really charged. The printed bill and receipt show the
  subtotal, the discount (with its % and reason), each line's share, the total and "You saved".
- **Discount approval:** a discount above **₹10,000 or 20% of the bill** (change the limits under
  Setup → Hospital Profile → Discount approval) needs the **Super Admin's approval**. The bill is saved
  and the Super Admin is told straight away (bell, and the Approvals tile on their dashboard), but it
  cannot be marked paid until it is approved; the database enforces it. The Super Admin sees them under
  **Money → Approvals** with each line's share, and can **Approve** or **Reject** with a note (a reason is
  required when rejecting). Rejecting puts the bill back to its full price. The person who made the bill
  is told the outcome. A Super Admin's own large discount is approved when they save it, and
  raising an approved discount asks again.
- **Notifications:** the bell in the header shows what concerns you, with a count of unread ones; it
  checks about once a minute while the app is open (and when you return to it) and shows a short
  message when something new arrives. Clicking one opens the page it is about. They are created by the
  database itself, so they happen whichever way the record was made, and never stop the action or tell
  the person who did it:
  *a new bill* → whoever takes payment (the Billing & Payments team, or the pharmacy for pharmacy
  bills); *a discount to approve* → the Super Admins, and its outcome → the person who made the bill;
  *a payment made by the hospital* → Accounts, Admin and the Super Admin, and the staff member paid
  (salary or doctor's fee); *a patient admitted* → the attending doctor and nurse, the assigned staff
  and the department's team; *staff newly assigned to a patient* → them; *a lab request* → the
  technician it was sent to, or all lab technicians (urgent ones say so), and its result → the doctor
  who asked; *a pharmacy order* → the pharmacists, and its dispensing → whoever sent it. Records dated
  more than a day or two back (sample data, imports) do not notify. Messages are in English. Read ones
  are cleared after 90 days.
- **Printing bills:** every bill prints on the hospital's letterhead (Print / Save as PDF) with its
  items, total in words, payment method and who received it. Once paid it prints as a **Payment
  Receipt**; saving a bill as Paid opens the receipt straight away. Print buttons are on the bill,
  the Billing list and the patient's bills.
- **Three prices and billing codes:**
  - *Prices.* Every pharmacy item has a **cost price** (what the vendor charges us), a **list
    price** (what we quote) and a **selling price** (what we charge after the discount; enter the
    discount % or the price, empty means the list price), and the form shows the margin. Tests, scans
    and procedures (Setup → Medical Tests) have a list and a selling price, and an optional cost
    for tests we send out. Bills charge the selling price and keep the list price, so the discount
    shows on the bill and the receipt. Purchases are entered at the cost price, and stock is valued
    at it until a purchase is recorded.
  - *Billing codes.* Every bill gets a short code from its kind: **PHA** (pharmacy), **LAB** (lab
    test), **RAD** (radiology) or **TRT** (treatment and consultation), for example
    `PHA-00012`, numbered separately for each kind. It never changes, shows on the bill, the
    receipt, the Billing list and the patient page, and can be given to the pharmacist, the payment
    collector or the accountant. Billing → **Find a bill by billing code** opens it whatever its
    date. Test bills take their kind from the test (Lab Test, Radiology or Procedure); on other bills
    choose it under "Kind of bill".
  - *Drug category.* Each pharmacy item can be marked **OTC, H, H1, H2 or X**. It is shown when
    dispensing (H1 and X remind the pharmacist to keep the register entry) and on the receipt.
  - *Receipt after dispensing.* **Dispense & print receipt** (and **Print receipt** afterwards, on
    Pharmacy Orders and the care note) prints the pharmacy receipt for the patient: the medicines
    given with quantity, list price, discount and price, the drug category, the total and the
    billing code, with payment due until it is marked paid.
- **CSV import templates:** every "Import from CSV" (pharmacy items, materials, medical tests,
  vendors, staff, referring doctors) has a **Download template** button: a file with the right
  column headings in order and sample rows to replace, ready to fill in and upload.
- **Pharmacy and Inventory:** the Pharmacy list (Pharmacy & Stock → Pharmacy) holds what the
  pharmacy sells; Materials holds consumables. **Inventory** shows the stock on hand of both, its
  value at average purchase cost, what came in and went out in any period, and a **Needs refill**
  list with a suggested order and its cost. At least **two weeks of supply** is kept: an item needs
  a refill when it is out, at or below the refill level set on it, or has less than two weeks'
  stock at the rate it was sold or used over the last 30 days; the suggested order covers four
  weeks of that use (or twice the refill level, if more), and each item shows about how many days
  its stock lasts. The dashboard's stock tile counts items the same way. Stock updates
  itself: a Pharmacy or Material purchase recorded under Payments adds stock, and a pharmacy bill
  takes it out (editing, cancelling or deleting either corrects it). Anything else is recorded on the
  Inventory page: items used on wards, expired or damaged stock, opening stock and stock counts.
  Each item's history shows every change and who made it. Pharmacy bills pick items from the list
  and show the stock while billing. Download the stock list as CSV for the accounts.
- **Financial Dashboard:** totals and charts for any period, money in and out by method, and the
  doctor and referral fees owed.
- **Duty Roster & Attendance:** clock in/out (server time), a weekly roster (Super Admin and
  Admin plan it; copy last week), "who was on duty" at any moment, and an attendance report
  (planned vs worked, late, absent) with manual corrections recorded.
- **Hospital Profile** (Super Admin): name, logo (upload, or design one from the initials),
  brand colour and contact details, used on the login page, header, browser tab, phone app icon
  and printouts, with a small "Powered by Seva".
- **Menus and features** (Hospital Profile → Menus, Super Admin): switch off what a hospital
  doesn't use: Billing, Payments, Doctor Fees, Referrals, Referral Fees, Financial Dashboard,
  Duty Roster, Departments, catalogs and more. A switched-off feature disappears everywhere, not
  just from the menu: e.g. Billing off removes the bills card and "Bill Test"/"Bill Meds" from the
  patient page and the billing totals from the Financial Dashboard; Doctor Fees off removes the
  fee from the care team, departments and payments. Features that depend on another switch off
  with it (fees need Payments; the Financial Dashboard needs Billing or Payments). No data is
  deleted. The list is in `src/config/modules.ts`; screens check it with `useFeatures()`.

### Vendor bills, batches and the pharmacy report

- **Vendors have a category**: Pharmacy, Material and/or Other (one vendor can be in several; the vendor list has a filter, and Pharmacy and Material payments only offer vendors of that kind). New vendors default to Pharmacy.
- **Vendor Bills** (Pharmacy & Stock): the **bill drives the lists**. Pick what the bill is for (Pharmacy, Material or Other), then the vendor, or leave it as *New vendor* and fill in the name, GSTIN, licences, phone and address from the bill. The vendor is made when the bill is saved (a vendor with the same GSTIN or name is reused, and its category is added if missing). Each line is matched to an existing item, or becomes a **new item** (Pharmacy list or Materials) made from the bill. *Pharmacy* lines are batches (batch number, expiry, manufacturer, HSN, pack, MRP, quantity, free quantity, rate, discount %, GST %) and add stock; *Material* lines add stock to the material (batch and expiry optional); *Other* lines are recorded for payment with no stock. Saving is all-or-nothing. **Take a picture of the bill** (or **Scan invoice**, which keeps the photo and fills the form as a draft) so the bill is on file; more photos can be added to a saved bill. Quantities must be in the item's own unit.
- **MRP, cost and selling price**: the list price is now called **MRP**. The cost and the **MRP printed on the latest bill** (by invoice date) set the item's cost and MRP; a bill with no MRP leaves it as it was, and an item with none stays blank (the price is typed at billing). The **selling price** is worked out at billing from the discount given, as before. Purpose is optional on a pharmacy item. CSV imports accept `MRP` (or `ListPrice`).
- **Seva Staging, Seva Hub and every hospital** need the schema file re-run for the vendor categories and the `record_vendor_bill` step.
- **Paying a vendor** is done in **Payments** (type *Vendor Bills*): pick the vendor, tick the unpaid invoices it settles and the payment method. Those invoices become Paid with the payment's date; deleting the payment makes them Unpaid again. The vendor bill form no longer has a paid/credit choice; its **Pay from Payments** button opens the payment with that invoice ticked. Payments are made for whole invoices.
- **Returns** (Pharmacy & Stock): *Patient return* is made against a pharmacy bill: the medicine goes back into the same batch (or is thrown away), and the refund is recorded in Payments as type *Refund* with its payment method. *Return to vendor* is made from a batch: the stock leaves, and the credit is deducted when you next pay that vendor (tick it in the Vendor Bills payment). Returns need the schema file re-run; Admins can delete one, which reverses its stock change.
- **Pharmacy items** also keep the **manufacturer**, **HSN code** and a **keep up to** level (the most to hold; *Refill when stock falls to* is the minimum). The Pharmacy list shows stock on hand against both levels and has a **Batches** button (batch number, expiry, remaining, supplier, invoice, cost). Suggested orders top up to the keep-up-to level. CSV import takes `Manufacturer`, `HSNCode` and `MaxLevel`.
- **Cost by batch:** the report's *Dispensed to patients* tab shows each row's unit cost (from its batch), cost and margin, less anything returned; rows given from no recorded batch have no cost.
- **Pharmacy Report**: *Dispensed to patients* (filter by date, medicine, batch, supplier, manufacturer, patient, payment, schedule, expiry) and *Stock by batch* (remaining, expiry highlighting). Both export to CSV.
- Re-run `supabase/migrations/20261016000000_seva_schema.sql` on each hospital's database to add the new tables and views.
- Do not record the same purchase both as a Vendor Bill and as a Pharmacy payment with medicine lines: both add stock.

### Quick visits and camps

- **Quick Visit** (Patients, and a button on the dashboard): one screen for a fast check-up without full registration, in the hospital (*Outpatient*) or at a *Camp*. It takes name, age, gender and mobile; vitals (BP, pulse, temperature, SpO₂, weight, height, sugar) with out-of-range flags and BMI; tests ticked from the price list, with a **Results** box for each test performed (and photos or reports at the bottom of it) (cardiac tests such as ECG, lipid profile, echo and TMT are shown first); notes, advice and follow-up. **Save & next** clears the form for the next person; **Save & print** gives a one-page slip.
- **Camps** (Patients): a camp has a name, date and place. Camp visits are free by default; outpatient visits total the ticked tests, and the fee can be changed either way.
- **Billing:** a visit with a fee becomes a bill in Billing (code `VIS-…`, kind *Quick visit*), even when the person is not a registered patient. The fee, the tests and whether it is paid come from the visit; marking it paid on the visit or on the bill updates the other. The payment method is chosen when the fee is marked paid. A bill whose fee is zero is removed while unpaid; a paid bill stays. Change the fee on the visit; take or undo the payment from the Billing list (Accounts cannot open Quick Visits).
- **Today's team:** on the Quick Visit form, *Choose who is working today* picks the few people on duty. Only they are offered as the doctor and helpers, and every visit starts with them filled in (a visit can untick someone). It is kept on that device for the day and starts empty the next day.
- **Findings per test:** a ticked test can use a Care Note Template (set up under Care Note Templates) for its findings. The device remembers each test's template. The findings print on the slip and export to CSV. Care note templates stay on in the light setting for this.
- **Leads:** each visit records whether the person agreed to be contacted and a lead status (New, Called, Booked, Not interested). The list filters by camp, type, flagged readings and follow-up, and exports to CSV.
- **Admit later:** the register-patient button on a visit opens the patient form with the name, gender and mobile number filled in, and links the visit to the new patient.
- Recording needs the person's consent (a tick on the form); the time is stamped by the database. A person cannot be entered twice on the same day for the same camp (same name and mobile).
- Switch it off under Hospital Profile → Menus and features (*Quick Visits & Camps*). Re-run the schema file on each hospital's database to add the `camps` and `quick_visits` tables.

#### Working without internet (camps)

- Open **Quick Visit** once with internet on each phone or tablet that will be used at a camp (this keeps the page, the camp list and the test prices on the device), and sign in. After that the screen opens and works with no signal.
- With no internet, **Save on this device** locks the visit with a passcode chosen on that device (AES-GCM, key from the passcode; the key is only in memory, so the passcode is asked again after the page is closed) and keeps it in the browser's own storage. Nothing is stored in plain text, not even names.
- When the internet is back, saved visits are sent automatically if the device is unlocked, or with **Send now** after entering the passcode. A sent visit is deleted from the device. A visit the hospital already has (same name, mobile, day and camp) is dropped, so a send that was cut off and repeated never makes two records. Sending needs the person to be signed in; if the login has expired they sign in again first.
- A forgotten passcode cannot be recovered: **Forgot it? Erase saved visits** removes what is on the device that has not been sent.
- This is the one place the app keeps patient details on a device. Everything else still comes from the server. Editing a visit, printing a slip and the other pages need internet.

- **Medicines on a quick visit**: the Medicines card (shown while Pharmacy and Pharmacy Orders are on) lets the doctor pick medicines from the pharmacy list and write the dose. Saving the visit sends them to the pharmacy as an ordinary **Pharmacy Order**; the pharmacist dispenses it from the usual batch stock (earliest expiry first) and that makes a **separate pharmacy bill**, collected at the pharmacy. The person need not be a registered patient: the order carries their name, and shows as *Quick visit* in the pharmacy queue. Changing the medicines changes the order while it is waiting; once dispensed, later edits don't make another order. Medicines print on the slip and export in the CSV, and work offline like the rest of the visit. The schema file must be re-run for this.
- **Walk-in sales**: on **Pharmacy Orders**, the pharmacy's **Walk-in sale** button sells medicines over the counter to someone who is not a patient of the hospital, for example with a prescription written elsewhere. It takes the customer's name, an optional mobile number, *Prescribed by* (the outside doctor or clinic, required for Schedule H1 and X medicines) and the medicines with quantities. Continuing makes an ordinary pharmacy order and opens the usual **Dispense** window, so stock comes from the batches (earliest expiry first) and the **pharmacy bill** is made with no patient record; the bill notes the prescriber and mobile number. Only the pharmacy can make one, nobody is notified (the pharmacist is already at the counter), and the order shows as *Walk-in* in the queue. The schema file must be re-run for this.

### Light setup for clinics and camps

Most visits are quick: an outpatient seen by a doctor, or a person at a camp, with vitals, an ECG, a few tests and a
small fee. Only a few patients are admitted. **Hospital Profile → Menus and features** has a one-click **Clinic &
camps (light)** setting that keeps Quick Visits, camps, billing, the test price list and the **pharmacy** (pharmacy
list, orders, inventory, vendors and vendor bills, so visit prescriptions can be dispensed from real stock), and
switches off what only admitted patients use (lab queue, materials, returns, insurance, departments, duty roster,
referrals and payments out). **Full hospital** turns everything back on. Switched-off features are skipped by the database too, so
the dashboard does less work. The dashboard starts with **Seen today** (outpatients, camps, follow-ups).

### Vitals (Setup → Vitals)

Blood pressure, pulse, temperature, SpO₂, weight, height and blood sugar are always on the Quick Visit form. The Admin
can add more for the need of the hour (respiratory rate, waist, peak flow, a rapid test result), each with a unit and a
normal range; readings outside the range are flagged. Switch one off when it is not needed. The name and unit are kept
on each visit, so renaming a vital later does not change old visits.

**Templates.** A template is a named set of vitals for one kind of check-up ("Cardiac camp", "Diabetes screening",
"General OPD"). Make them under Setup → Vitals → Templates by ticking the vitals each one asks for. On the Quick Visit
form, the Vitals box has a Template picker at its top; only that template's vitals are shown (a reading already typed
stays visible). A camp can have a default template (Camps → edit), which the form starts with for that camp; otherwise
it starts with the one used last on that device. With no templates, every vital is shown. The visit remembers its template.

**Date of birth.** The Quick Visit form takes a date of birth and works out the age on the day of the visit (months for
a baby under one). If the date of birth is not known, leave it empty and type the age. "Admit later" carries the date of
birth over to the registration form.

### Insurance and Aarogyasri (admitted patients)

For inpatients, the registration form has an **Insurance / Aarogyasri** section (scheme, insurer or TPA, policy or
health card number, validity, scanned documents). On a bill, **Insurer pays (₹)** is the part claimed from the
insurer; the patient pays the rest. The bill goes into a claim, and is **Paid only when the patient has paid their
share and the claim is Settled**. **Insurance Claims** lists the claims with what is still waiting from insurers, and
records approval, the amount received, the date and reference. Money totals count what has actually come in.
Switch the feature off under Menus and features if a hospital does not use it.

## Online payment providers (future)

The app is ready for an online payment provider such as Razorpay, PhonePe or Cashfree, so bills
can be paid by UPI or card and marked Paid automatically. None is connected yet. To connect one
(`src/lib/payments/gateways.server.ts` explains it in detail):

1. Implement the `PaymentGateway` interface for the provider (create an order; check the
   signature on its webhook) and add it to `GATEWAYS`. Its keys go in environment variables.
2. In the provider's dashboard, set the webhook to
   `https://<address>/api/payment-gateways/<provider>/webhook`.
3. Add a "Pay online" button where bills are shown that calls
   `POST /api/payment-gateways/<provider>/orders` with the bill id and opens the provider's
   checkout with the reply. `GET /api/payment-gateways` lists the connected providers.

Each attempt is recorded in `payment_transactions`; when the provider confirms a payment, the
bill is marked Paid with the payment method and an audit entry. A **test provider** lets you try
the flow without an account: set `SEVA_TEST_GATEWAY_SECRET` in development only.

## Performance and data use

Supabase and Vercel bill mainly for data transferred and compute, not per request, and the
included amounts are generous for a hospital. The app still keeps traffic small:

- **Pages are static:** built once and served from Vercel's CDN, rebuilt when the hospital profile
  is saved (and otherwise once a day). Logins are checked locally from the session token
  (`getClaims`), not with a call to Supabase on each page.
- **No prefetching of unopened pages:** links fetch a page only when hovered or touched, just
  before the click (`src/components/app-link.tsx`), instead of every link on screen; patient pages
  are the only server-rendered pages, so this also avoids server calls on Vercel.
- **Lists that stay small as records grow:** the Patient Dashboard loads patients in care and those
  discharged in the last 30 days (older ones on request, or found by name); the bill form offers
  the same patients; the payment form lists only fee cases still to pay; Billing loads only the
  columns a row shows; Payments looks up only the patients it names.
- **Loaded when opened:** charts, the ID-card scanner, sample data, stock dialogs, a patient's
  audit trail and the patient page's catalogs (tests, templates, medicines).
- **No web fonts:** the device's own fonts (Telugu included); the header logo uses a 96 px copy.
- **Totals in the database:** the Financial Dashboard calls `financial_summary()` and receives a
  2 KB summary instead of every bill and payment.
- **Only what each screen shows:** the Patient Dashboard loads names, care teams and the latest
  note; lists load the chosen period only (Billing and Payments default to the last 30 days, with
  status, method and staff filters applied by the database on indexed columns).
- **In-tab cache** (`src/lib/data/cache.ts`, memory only): staff, departments and catalogs for 10
  minutes, dashboards for 1 minute, image links for 50 minutes so photos come from the browser's
  cache. Saving clears the related entries; dashboards have a Refresh button.
- **Database rules run once per query:** the row level security policies call their helper
  functions as `(select …)`, so Postgres evaluates them once instead of once per row.
- **Images** are shrunk in the browser to about 100–150 KB before upload.

## Security and compliance

- **Salaries** are readable only by the roles that manage staff (`staff_salaries()`); other
  staff can see colleagues' names and roles but not their pay.
- **Logins:** Supabase Auth (email and password). Staff are invited from the app; there is no
  public sign-up. Roles: Super Admin, Admin, Doctor, Nurse, Receptionist, Accounts, Lab Technician, Pharmacist.
- **Row level security** on every table: only signed-in, active staff can read or write; deletes
  need a Super Admin (unpaid bills excepted); payments, fees, attendance and settings are limited
  to the roles that manage them.
- **Files:** patient images are in a private bucket and shown through links that expire after an
  hour. Logos are in a public bucket that only the Super Admin can change.
- **Audit trail:** patient, bill, payment and staff changes go to an append-only `audit_log`; the
  database records who made each change.
- **DPDP Act 2023:** a patient can't be registered without consent; the time, consent text
  version and staff member are saved. Patient data export and erasure are built but off
  (`PATIENT_DATA_REQUESTS_ENABLED` in `src/config/features.ts`).
- **Aadhaar:** only the last four digits are stored (`XXXX XXXX 1234`); Aadhaar card images are
  used for extraction and then discarded.

## Sample data

For trying the app out (never on a live hospital): log in as the Super Admin and open
**Setup → Sample Data**. **Load Sample Data** adds about six months of activity:
8 staff in 3 departments, 30 patients with notes, tests, bills and fees, referring doctors on
fixed and percentage terms, payments, and a duty roster with clock-ins. It only loads into a
database with no patients. **Remove Sample Data** deletes all of it and nothing else. Sample
staff can't log in.

## Using it on phones and tablets

- **Android (Chrome):** menu ⋮ → *Add to Home screen* / *Install app*.
- **iPhone/iPad (Safari):** Share → *Add to Home Screen*.

It opens full screen with the hospital's icon. Without internet it shows a "You're offline" page;
no patient data is stored on the device.

## Development

```bash
npm install
cp .env.example .env.local   # your Supabase project's URL and keys
npm run build && npm start   # http://localhost:5000
npm run dev                  # while changing code (reloads on edits)
npm run typecheck
```

| Where | What |
|---|---|
| `supabase/migrations/` | The database: tables, security rules, functions, storage (safe to re-run) |
| `src/app/` | Pages and API routes (Next.js App Router) |
| `src/lib/data/` | All database access, and the in-tab cache |
| `src/lib/payments/` | Online payment provider interface |
| `src/lib/branding.ts`, `src/components/branding-provider.tsx` | Hospital name, logo and colour |
| `src/lib/storage.ts`, `src/lib/images.ts` | Image upload, signed links and compression |
| `src/config/navigation.ts` | Every page: menu section, label, icon, roles and feature (drives the menu and the page guard) |
| `src/config/permissions.ts` | Role lists per screen and action (mirrored by the database rules) |
| `src/components/page-guard.tsx`, `src/components/page.tsx` | Sign-in, role and feature check for every page; page header and layout |
| `src/lib/i18n/`, `src/components/language-provider.tsx` | English/Telugu: `t('text')`, translations per area |
| `src/lib/format.ts`, `src/lib/csv.ts`, `src/components/date-field.tsx`, `src/components/csv-import.tsx` | Shared money/date formatting, CSV export/import, date input |
| `src/config/modules.ts`, `src/hooks/use-features.ts` | Features a hospital can switch off |
| `src/lib/inventory.ts`, `src/app/inventory/` | Stock status, value and refill suggestions |
| `scripts/migrate-hospitals.mjs` | Applies the database files to every hospital |

Adding a page: create it under `src/app/`, add it to `NAV_ITEMS` in `src/config/navigation.ts`
(section, roles, feature) and start it with `PageBody` and `PageHeader`; the guard handles sign-in,
roles and switched-off features, so the page itself has no access checks. Wrap its title and main
buttons in `t()` and add the Telugu to `src/lib/i18n/te/`.

Database changes: edit `supabase/migrations/20261016000000_seva_schema.sql` (or add a file) so it can be re-run (`if not
exists`, `create or replace`, drop-then-create for policies and triggers), and keep column names
the snake_case form of the TypeScript fields in `src/types`.
