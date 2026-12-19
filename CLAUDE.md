# Seva: working context

Seva is a multi-hospital management app: Next.js 15 (App Router) + React 18 + Supabase + Tailwind/Radix, deployed on Vercel.
Each hospital has its **own Supabase project and its own Vercel project**; the code and the schema file are shared.

**Read this file at the start of a session. Update it in the same change whenever a feature, table, module, role or
procedure is added or altered** (see "Keeping this file current" at the bottom). The README holds the user-facing feature
descriptions; this file holds the map, the rules and the lessons learned. Do not duplicate the README here, point to it.

---

## 1. Where things are

| Need | Place |
|---|---|
| Feature descriptions (user-facing) | `README.md` (sections: Features, Vendor bills/batches/pharmacy report, Quick visits and camps, Light setup, Vitals, Insurance, Releasing, Performance, Security) |
| Whole database | `supabase/migrations/20261016000000_seva_schema.sql` (one idempotent file, re-run on every hospital) |
| Pages | `src/app/<route>/page.tsx`; forms are `src/app/<route>/form/page.tsx` |
| Server routes | `src/app/api/{hospital-profile,patients/[patientId],payment-gateways,sample-data,staff}` |
| Data access (all reads/writes) | `src/lib/data/index.ts` (+ `cache.ts`) |
| Menu and page access | `src/config/navigation.ts` (`NAV_ITEMS` drives the menu and `PageGuard`) |
| Roles | `src/config/permissions.ts` (`ALL_ROLES`: Super Admin, Admin, Doctor, Nurse, Receptionist, Accounts, Lab Technician, Pharmacist) |
| Who performs which duty | `src/config/responsibilities.ts` (kept in step with the SQL `responsible()`) |
| Feature switches | `src/config/modules.ts` (`MODULES`, `MODULE_PRESETS`), stored in `hospital_profile.disabled_modules` |
| Hard-coded flags | `src/config/features.ts` (`PATIENT_DATA_REQUESTS_ENABLED = false`) |
| Hooks | `src/hooks/use-features.ts` (`isOn(key)`), `use-workflow.ts` (`canProcessPharmacy`, `canCollect`) |
| Types | `src/types/*` (field names are the camelCase of the DB columns) |
| Care-team check | `src/lib/assignment.ts` (`isAssignedTo`) and SQL `is_my_patient()` |
| Translations (Telugu) | `src/lib/i18n/te/{ai,common,money,patients,staff-setup,stock}.ts` |
| Offline entry | `public/sw.js`, `public/offline.html`, `src/lib/offline/{queue,refdata,sync}.ts`, `src/components/offline-queue.tsx` |
| AI (scan, summaries) | `src/ai/{actions,messages,provider,flows}` |
| Other helpers | `src/lib/{batches,discount,duty,inventory,pricing,csv,format,amount-in-words,images,storage,payments}` |
| CI / release | `.github/workflows/{check,release,staging-database}.yml`, `scripts/migrate-hospitals.mjs`, `hospitals.example.json` |

`src/middleware.ts` refreshes the Supabase session and shows a setup page (503) when the two `NEXT_PUBLIC_SUPABASE_*`
variables are missing. Public paths are listed in `src/config/public-paths.ts`.

Pages present: admin, approvals, auth, billing, camps, dashboard, departments, duty, financial-dashboard,
forgot-password, hospital-profile, insurance-claims, inventory, lab, login, materials, medical-tests, patient-care,
patients, payment-methods, payments, pharmacy, pharmacy-orders, pharmacy-report, profile, quick-visits, referring-doctors,
returns, set-password, staff, vendor-bills, vendors, vital-types.

## 2. Features (one line each; details in the README)

- **Patients:** one-page registration, patient type (inpatient / outpatient / other), care notes and templates, tests, Bed/ICU/pharmacy/lab bills. A person is registered once: unique on mobile number + ID number (`patients_person_idx`); the form looks them up as the number and ID are typed and links to the existing profile (`patients.findByPersonKey`). The patient name on a bill links to the patient page.
- **Billing and payments:** bills, discounts with approval (`decide_discount`), payment methods, payments out (salaries, vendors, doctor and referral fees), financial dashboard.
- **Pharmacy:** medicines with manufacturer, HSN, MRP, cost, reorder levels; pharmacy orders from care notes and quick visits; **walk-in sales** (no patient, pharmacist only; Schedule H1/X needs *Prescribed by*); purpose links to care templates; returns by patients and to vendors.
- **Vendors and stock:** vendor categories (pharmacy / material / other); **vendor bills build the item lists** through `record_vendor_bill` (name, batch, expiry, cost; MRP optional and left blank when absent); photo of the bill kept; stock is per batch, earliest expiry first; cost of an item sold is tied to its batch; pharmacy report.
- **Quick visits and camps:** fast visit for outpatients and camps (vitals from vital templates, ECG and tests with per-test results, notes, date of birth for age, today's team, medicines going to the pharmacy as a separate bill, optional visit fee as a `VIS-` bill); camps with locations; insights per day and per location; link a visit to an existing patient; works offline.
- **Insurance and Aarogyasri** for admitted patients: scheme and card numbers, claims and settlement, scanned documents; a bill is paid only when the insurer has paid.
- **Setup:** vital types and templates, medical tests, payment methods, departments, hospital profile, module switches and presets ("Clinic & camps (light)" and "Full hospital").
- **Staff:** roles, shifts, attendance (clock in/out), duty roster, salaries (Super Admin and Accounts only); staff are created through `src/app/api/staff/route.ts` (emailed invite).
- **AI Assist:** reads ID cards, prescriptions, lab reports and vendor bills from photos (needs `ANTHROPIC_API_KEY` / `GOOGLE_GENAI_API_KEY`).

## 3. Database conventions

Tables: staff, referring_doctors, medical_test_catalog, medications, materials, vendors, treatment_templates,
payment_methods, hospital_profile (single row id=1), hospital_links, departments, department_staff, patients, care_notes,
patient_tests, test_requests, bills, payments, payment_transactions, pharmacy_orders, stock_movements, purchase_invoices,
purchase_invoice_items, stock_batches, staff_shifts, staff_attendance, audit_log, notifications, insurance_claims, camps,
quick_visits, vital_types, vital_templates, pharmacy_returns, pharmacy_return_lines.
Views: `stock_batch_summary`, `pharmacy_dispensed_report`.
Callable functions: camp_visit_counts, can_see_bills, clock_in, clock_out, decide_discount, financial_summary, home_summary,
`inventory_summary(date, date)`, lab_technicians, module_on, page_allowed, `record_vendor_bill(vendor, invoice, lines)`,
responsible, set_my_language, staff_salaries, update_my_profile.

Rules to keep:
- The schema file must stay **idempotent** (`create ... if not exists`, `create or replace`, guarded `alter`). New blocks go
  **before** the anchor comment `-- Speed for the everyday screens`.
- Column names are the snake_case of the TS fields in `src/types`. When a column is added, update the type, `fromRow`/`toRow`
  mapping in `src/lib/data/index.ts`, and the `*_COLUMNS` list there.
- Every table has RLS. Policies use `is_active_staff()`, `has_role()`, `page_allowed(page)`, `can_process_pharmacy()`, `module_on()`.
  Triggers are `security definer set search_path = public`.
- `stock_movements` are **insert only** (never edited). Stock is moved by triggers (`sync_item_stock`, `sync_bill_stock`,
  `remove_batch_stock`, `update_item_from_batch`). Do not write stock numbers by hand.
- `bills.patient_id` and `pharmacy_orders.patient_id` are **nullable** (quick-visit and walk-in bills have no patient).
- `guard_doctor_fee` stops anyone but Super Admin/Accounts changing a patient's doctor-fee payment link; `guard_pharmacy_bill` guards pharmacy bills.
- `notify_pharmacy_events` is defined twice in the schema file; the later definition wins.
- **Role access (keep UI and database in step):** money is for the **Super Admin and Accounts**; everyone else sees only what their own work needs. Page roles are `PAGE_ROLES` in `src/config/permissions.ts` and `roles_for_page()` in the schema; duties are `DEFAULT_RESPONSIBILITIES` and `roles_for_duty()`. Bills are decided **per bill**: `can_see_all_bills()` (Billing page roles: Receptionist, Accounts; or the `collectPayments` duty) sees all; `can_see_bill(type, category, patient)` also lets whoever dispenses / takes pharmacy payment see **Pharmacy** bills only (Pharmacist) and whoever performs tests see **Lab/Radiology** bills only (Lab Technician); `bills_select` additionally lets a **Doctor or Nurse read (never change)** the bills of patients on their care team (`is_my_patient()`, shown read-only via `canSeeBillsOf(patient)`). Payments, Financial Dashboard: Accounts. Vendor bills, Returns, Pharmacy Report: Accounts + Pharmacist. Insurance Claims: Receptionist + Accounts (`page_allowed('insuranceClaims')`). Salaries (`staff_salaries()`, `SALARY_ROLES`): Super Admin + Accounts; the staff API leaves salaries alone for anyone else. Doctor-fee links (`guard_doctor_fee`, `FEE_ROLES`): Super Admin + Accounts; the attending doctor sees their own fee read-only. Admin has no money pages by default (the Super Admin can grant a page under Hospital Profile → Who can see what; that overrides these defaults). Money in the UI (bill amounts, test prices, fees, dispensed amounts) is hidden when `useWorkflow().canSeeBills` is false. Nurses and doctors can open every patient clinically. The Pharmacy Orders menu item opens only for pharmacy duties (`dispense`, `collectPharmacy`), not `sendToPharmacy`.
- **Existing patients:** the mobile number identifies the person first, then the ID card or the name. `patients.findByPersonKey` runs as the number, ID and name are typed; `ExistingPatientDialog` (`src/components/patient/existing-patient-dialog.tsx`) says the patient exists and offers *Open and update* (`/patients/new?editPatientId=`) or, unless mobile + ID match, *This is a different patient*. The database unique key `patients_person_idx` (mobile + ID) is the backstop. Saving also checks name + date of birth with the same dialog.
- Known limit: `patients.doctor_fee` / `referral_fee` and the medicine/test price lists are readable by any active staff at the database level (the UI hides them); a column-level split would need a view.
- Write a Telugu string for every new visible label (append to `te/stock.ts`); **check for duplicate keys across all files in `te/` first**.
- Add a module key in `src/config/modules.ts` for any switchable area, and decide whether the light preset turns it off.

## 4. Hospitals and environments

Supabase projects (no keys in this file):
- Seva Hub `laaruotpqzmdirxvhhmj`
- Father Colombo `qgbctvvaffjarohllwkx`
- Seva Staging `bhkonfklxfyglclrwccl`: **paused** and missing the newer schema; leave alone unless asked.

Vercel: Production tracks `main`. `NEXT_PUBLIC_*` variables are type **Config** (Secret cannot be used for `NEXT_PUBLIC_`); the
service role key is a Secret; Preview is left unticked. Required variables are in `.env.example`
(`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_GENAI_API_KEY`).
Father Colombo has its own Vercel project with its own values. The `HOSPITALS_JSON` secret (for the Release workflow) is **not set**.

All data in the live databases is **test data** (user's statement, Dec 2026); a purge of everything before 13 Dec 2026 was done.

## 5. How changes are made (procedure)

1. Branch from `origin/main` as `claude/<topic>-$(date +%s)$RANDOM`. Never force-push.
2. Edit code and the schema file. Run `npx tsc --noEmit`; for UI changes build with
   `NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=test npm run build`.
3. Test schema changes on a scratch Postgres (load the whole file twice to prove it is idempotent) before any live database.
4. Commit locally. **Do not push, open a PR, merge or touch a live database without the user's yes.**
5. After a yes: push, open the PR (`gh api repos/Kota-coder/Studio_health/pulls -X POST ...`; GraphQL is refused, use REST),
   wait for the `check` run, squash-merge with `gh api -X PUT repos/Kota-coder/Studio_health/pulls/N/merge -f merge_method=squash`.
6. Apply the schema delta to **both** live databases (Supabase MCP `execute_sql`), then verify (below).
7. Commit messages end with the `Co-Authored-By` and `Claude-Session` lines given by the session; PR bodies end with the generated-with line. No model identifier in repo files.

### Applying schema to a live database
- Do not retype long SQL; copy it verbatim from the schema file's diff, in ordered parts.
- Add a column **before** editing a function that uses it (SQL-language function bodies are validated when created).
- Edit an existing function in place with `pg_get_functiondef` + `replace` inside a `DO` block that raises if nothing changed.
  The live `inventory_summary` signature is `(date, date)` and its body has CRLF line endings.
- Verify by fingerprint: `left(md5(regexp_replace(prosrc,'\s+','','g')),6)` per function against the same hash of the file's
  last `$$...$$` body, plus counts of triggers, policies, indexes, columns and constraints on both databases.
- For destructive clean-ups: rehearse inside a `DO` block that ends with `raise exception 'DRY RUN'`, read the counts, then run it for real.

### Creating a staff login directly (when asked)
Needs hospital, name, 10-digit phone, email, role and a temporary password. The app has no usernames (login is the email).
Create the auth user and the `staff` row (with `auth_user_id`), write an audit-log row, and confirm the login works.
People change their password on `/profile`; `/set-password` is for invites.

## 6. Testing toolkit (local; rebuild when needed)

- Scratch Postgres 16 for schema tests; a small mock Supabase server plus Playwright for browser checks (phone 390px and
  desktop 1280px; check no sideways scroll and no console errors). Chromium is pre-installed; use `require('playwright')`.
- The mock's `home_summary` does not apply the SQL role gates (a Nurse still sees the Bills tile in it); check role gating on the real function or a scratch Postgres (stub `auth`, `storage`, grants to `authenticated`, then `set role authenticated` + `request.jwt.claim.sub`). `initdb` must run as the `postgres` user in `/tmp/pgs`.
- Tests tick the consent box (`#qvConsent`) and enter BP on the quick-visit form. Dispensing is the **Pharmacist** duty, so run
  pharmacy tests as a Pharmacist.
- `check.yml` runs `tsc` and `build` on PRs and `main` (Node 22).

## 7. Standing rules from the user

- Never paste secrets in chat; the user copies keys themselves. Treat the user's email as private.
- Keep the app light: most visits are quick (outpatient or camp) handled by a doctor and a few staff; admitted-patient features
  (insurance, bed/ICU) stay out of the way for them.
- Camps are normally free of charge; MRP is the list price printed on the vendor bill and may be blank; the selling price comes
  from the discount at billing time.
- Stop only processes you started.

## 8. Keeping this file current

When you add or change something, in the same pull request:
- add or edit the one-line entry in section 2 and any new table/view/function in section 3;
- add new files or routes to section 1;
- record any new module key, role, duty, environment variable or workflow step;
- add a gotcha here if it cost time to learn.
Ask yourself before finishing: "Would the next session know this exists and how to use it from this file?"
