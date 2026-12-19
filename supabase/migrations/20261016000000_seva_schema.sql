-- =============================================================================
-- Seva — the complete database in one script.
--
-- Run it in the Supabase SQL Editor (or `npm run migrate:hospitals`) for each hospital's
-- project. It is safe to run on:
--   * a brand-new, empty project,
--   * a project where an earlier attempt stopped half way,
--   * a database set up with the earlier step-by-step scripts (it brings it up to date),
-- and running it again changes nothing.
--
-- Conventions
--   * Column names are the snake_case form of the TypeScript field names in src/types,
--     so src/lib/data maps rows <-> objects mechanically.
--   * Optional fields are nullable: the app writes null when a form field is cleared.
--   * Dates the UI captures as "dd/MM/yyyy" (date of birth, bill date, ...) stay text;
--     bills and payments also get a real date column worked out from them, for filters.
--     Record timestamps (created_at) are timestamptz.
--   * Every table has row level security. Policies call the helper functions inside
--     (select ...) so Postgres evaluates them once per query, not once per row.
-- =============================================================================

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- Staff (linked to Supabase Auth users) and the helpers the policies use
-- -----------------------------------------------------------------------------

create table if not exists public.staff (
  id            bigint generated always as identity primary key,
  auth_user_id  uuid unique references auth.users (id) on delete set null,
  name          text not null,
  phone_number  text default '',
  email         text not null unique,
  role          text not null,
  hire_date     text default '',
  salary        numeric(12, 2),
  active        boolean not null default true,
  preferred_language text not null default 'en',  -- 'en' or 'te' (Telugu)
  created_at    timestamptz not null default now()
);
alter table public.staff drop constraint if exists staff_role_check;
alter table public.staff add constraint staff_role_check
  check (role in ('Super Admin', 'Admin', 'Doctor', 'Nurse', 'Receptionist', 'Accounts', 'Lab Technician', 'Pharmacist'));

-- SECURITY DEFINER so they can read staff without recursing through staff's own policies.
create or replace function public.current_staff_id() returns bigint
language sql stable security definer set search_path = public as $$
  select id from public.staff where auth_user_id = auth.uid() and active
$$;

create or replace function public.current_staff_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.staff where auth_user_id = auth.uid() and active
$$;

create or replace function public.is_active_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.staff where auth_user_id = auth.uid() and active)
$$;

create or replace function public.has_role(roles text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.current_staff_role() = any (roles), false)
$$;

-- Whether the hospital uses a switchable feature (Hospital Profile → Menus and features).
-- (plpgsql so it can be created before hospital_profile below.)
create or replace function public.module_on(module_key text) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return not exists (select 1 from public.hospital_profile where module_key = any (disabled_modules));
end
$$;

-- With Lab Requests on, test results are recorded by lab technicians (or the Super Admin);
-- with Pharmacy Orders on, medicines are dispensed and billed by pharmacists (or the Super Admin).
-- Departments and their responsibilities: which roles carry out each duty, as set on the
-- Hospital Profile page (hospital_profile.responsibilities), or these defaults. The Super
-- Admin can always step in. Keep the defaults in step with src/config/responsibilities.ts.
-- The roles that carry out a duty: the hospital's setting, or these defaults.
create or replace function public.roles_for_duty(duty text) returns text[]
language plpgsql stable security definer set search_path = public as $$
declare
  roles text[];
begin
  select array(select jsonb_array_elements_text(responsibilities -> duty)) into roles
  from public.hospital_profile where id = 1 and responsibilities ? duty;
  if roles is null then
    roles := case duty
      when 'requestTests' then array['Admin', 'Doctor', 'Nurse']
      when 'sendToPharmacy' then array['Admin', 'Doctor', 'Nurse']
      when 'performTests' then array['Lab Technician']
      when 'dispense' then array['Pharmacist']
      when 'collectPharmacy' then array['Pharmacist']
      when 'collectPayments' then array['Receptionist', 'Accounts']
      else array[]::text[]
    end;
  end if;
  return roles;
end
$$;

create or replace function public.responsible(duty text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_role(array['Super Admin']) or public.has_role(public.roles_for_duty(duty))
$$;

-- Page access: which roles may open the pages whose data the database protects (billing,
-- payments, the financial dashboard and inventory), as set on the Hospital Profile page
-- (hospital_profile.page_access), or these defaults. Keep the defaults in step with PAGE_ROLES
-- in src/config/permissions.ts. The Super Admin always may.
-- The roles that may open a page (see page_allowed()).
create or replace function public.roles_for_page(page text) returns text[]
language plpgsql stable security definer set search_path = public as $$
declare
  roles text[];
begin
  select array(select jsonb_array_elements_text(page_access -> page)) into roles
  from public.hospital_profile where id = 1 and page_access ? page;
  if roles is null then
    roles := case page
      when 'billing' then array['Receptionist', 'Accounts']
      when 'payments' then array['Accounts']
      when 'financialDashboard' then array['Accounts']
      when 'inventory' then array['Admin', 'Doctor', 'Accounts', 'Pharmacist']
      when 'vendorBills' then array['Accounts', 'Pharmacist']
      when 'insuranceClaims' then array['Receptionist', 'Accounts']
      when 'pharmacyReport' then array['Accounts', 'Pharmacist']
      when 'returns' then array['Accounts', 'Pharmacist']
      else array[]::text[]
    end;
  end if;
  return roles;
end
$$;

create or replace function public.page_allowed(page text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_role(array['Super Admin']) or public.has_role(public.roles_for_page(page))
$$;

-- Who may read and change bills. Money is for the Super Admin and Accounts; the others see only
-- what their own work needs:
--  * all bills: the roles allowed on the Billing page, and whoever the hospital makes responsible
--    for taking payment for bills (Receptionist, Accounts by default);
--  * pharmacy bills only: whoever dispenses or takes payment for pharmacy bills (Pharmacist);
--  * lab and radiology bills only: whoever carries out tests (Lab Technician);
--  * doctors and nurses read (never change) the bills of the patients on their care team.
create or replace function public.can_see_all_bills() returns boolean
language sql stable security definer set search_path = public as $$
  select public.page_allowed('billing') or public.responsible('collectPayments')
$$;
-- Some bills (the Billing screen shows what the database lets through).
create or replace function public.can_see_bills() returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_see_all_bills() or public.responsible('performTests')
         or public.responsible('dispense') or public.responsible('collectPharmacy')
$$;
-- One bill, by its type, category and patient.
create or replace function public.can_see_bill(p_type text, p_category text, p_patient bigint) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return public.can_see_all_bills()
    or ((public.responsible('dispense') or public.responsible('collectPharmacy'))
        and (p_category = 'Pharmacy' or (p_category is null and p_type = 'Pharmacy')))
    or (public.responsible('performTests') and p_category in ('Lab', 'Radiology'));
end
$$;

-- Whether the signed-in staff member is on this patient's care team (attending doctor or nurse,
-- or assigned to the patient). A nurse sees the bills of these patients and no others.
create or replace function public.is_my_patient(p_patient_id bigint) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  -- plpgsql (not sql) because this is defined before the patients table exists.
  return p_patient_id is not null and exists (
    select 1 from public.patients p
    where p.id = p_patient_id
      and (p.attending_doctor_id = public.current_staff_id() or p.attending_nurse_id = public.current_staff_id()
           or public.current_staff_id() = any (coalesce(p.assigned_staff_ids, '{}')))
  );
end
$$;

-- Notifications. Who to tell, and the one function that writes them. Notifying never stops
-- the action that caused it, and never tells the person who did it.
create or replace function public.staff_with_roles(roles text[]) returns bigint[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(id), '{}') from public.staff where active and role = any (roles)
$$;
create or replace function public.staff_for_duty(duty text) returns bigint[]
language sql stable security definer set search_path = public as $$
  select public.staff_with_roles(public.roles_for_duty(duty))
$$;
create or replace function public.super_admins() returns bigint[]
language sql stable security definer set search_path = public as $$
  select public.staff_with_roles(array['Super Admin'])
$$;

create or replace function public.notify(p_recipients bigint[], p_kind text, p_title text, p_body text, p_link text) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (recipient_staff_id, kind, title, body, link)
  select s.id, p_kind, p_title, p_body, p_link
  from public.staff s
  where s.active and s.id = any (coalesce(p_recipients, '{}')) and s.id is distinct from public.current_staff_id();
  -- Keep it tidy: what was read or ignored three months ago goes.
  delete from public.notifications
  where recipient_staff_id = any (coalesce(p_recipients, '{}')) and created_at < now() - interval '90 days';
exception when others then
  null;
end
$$;

-- With Lab Requests on, test results are recorded by the laboratory; with Pharmacy Orders on,
-- medicines are dispensed and billed by the pharmacy.
create or replace function public.pharmacy_orders_on() returns boolean
language sql stable security definer set search_path = public as $$
  select public.module_on('pharmacyOrders') and public.module_on('medications') and public.module_on('billing')
$$;
create or replace function public.can_process_lab() returns boolean
language sql stable security definer set search_path = public as $$
  select not public.module_on('labRequests') or public.responsible('performTests')
$$;
create or replace function public.can_process_pharmacy() returns boolean
language sql stable security definer set search_path = public as $$
  select not public.pharmacy_orders_on() or public.responsible('dispense')
$$;

-- "dd/MM/yyyy" text -> date; null when it isn't a valid date in that format.
create or replace function public.parse_dmy(value text) returns date
language plpgsql immutable as $$
begin
  if value ~ '^\d{2}/\d{2}/\d{4}$' then
    return to_date(value, 'DD/MM/YYYY');
  end if;
  return null;
exception when others then
  return null;
end
$$;

-- -----------------------------------------------------------------------------
-- Reference data and catalogs
-- -----------------------------------------------------------------------------

create table if not exists public.referring_doctors (
  id                        bigint generated always as identity primary key,
  name                      text not null,
  location                  text default '',
  phone_number              text default '',
  contact_number            text default '',
  email                     text default '',
  specialization            text default '',
  notes                     text default '',
  default_referral_fee      numeric(12, 2),   -- suggested fixed fee per referred patient
  default_referral_percent  numeric(5, 2),    -- or suggested % of procedures billed
  created_at                timestamptz not null default now()
);

create sequence if not exists public.medical_test_catalog_seq;
create table if not exists public.medical_test_catalog (
  id             text primary key default 'test_cat_' || nextval('public.medical_test_catalog_seq'),
  name           text not null,
  category       text default '',
  description    text default '',
  default_price  numeric(12, 2)
);

create sequence if not exists public.medications_seq;
create table if not exists public.medications (
  id                   text primary key default 'med_' || nextval('public.medications_seq'),
  name                 text not null,
  treatment            text default '',
  list_price           numeric(12, 2) default 0,
  quantity_in_package  numeric(12, 2),
  unit_of_measure      text default '',
  additional_notes     text default '',
  reorder_level        numeric(12, 2)  -- warn when stock falls to this (null: no warning)
);

create sequence if not exists public.materials_seq;
create table if not exists public.materials (
  id                                  text primary key default 'mat_' || nextval('public.materials_seq'),
  name                                text not null,
  category                            text default '',
  unit_of_measure                     text default '',
  list_price                          numeric(12, 2),
  associated_treatment_template_name  text default '',
  notes                               text default '',
  reorder_level                       numeric(12, 2)
);

create sequence if not exists public.vendors_seq;
create table if not exists public.vendors (
  id              text primary key default 'vendor_' || nextval('public.vendors_seq'),
  name            text not null,
  contact_person  text default '',
  phone_number    text default '',
  email           text default '',
  address         text default '',
  notes           text default ''
);
-- Printed on every invoice a supplier sends.
alter table public.vendors
  add column if not exists gstin                text default '',
  add column if not exists drug_licence_numbers text default '',
  -- Several contacts per supplier: [{name, phone, email, role}]. The first also fills the single contact fields above.
  add column if not exists contacts             jsonb not null default '[]'::jsonb;

create sequence if not exists public.treatment_templates_seq;
create table if not exists public.treatment_templates (
  id               text primary key default 'user_tpl_' || nextval('public.treatment_templates_seq'),
  name             text not null,
  description      text default '',
  care_note_fields jsonb default '[]'
);

-- Ways money is received (bills) or paid out (payments); managed by the Super Admin.
create table if not exists public.payment_methods (
  id          bigint generated always as identity primary key,
  name        text not null unique,
  used_for    text not null default 'Both',
  active      boolean not null default true,
  sort_order  integer not null default 100,
  created_at  timestamptz not null default now(),
  constraint payment_methods_used_for_check check (used_for in ('Both', 'Bills', 'Payments')),
  constraint payment_methods_name_check check (length(trim(name)) > 0)
);

-- The hospital's own name, logo, colour and contact details (one row per hospital).
create table if not exists public.hospital_profile (
  id                  smallint primary key default 1,
  name                text not null default 'Seva',
  short_name          text,
  tagline             text,
  address             text,
  phone               text,
  email               text,
  website             text,
  registration_number text,
  brand_color         text not null default '#2563eb',
  logo_folder         text,         -- folder in the public "branding" bucket; new folder per change
  disabled_modules    text[] not null default '{}', -- menu sections this hospital has switched off (src/config/modules.ts)
  configured_at       timestamptz,  -- first time the Super Admin saved the profile
  updated_at          timestamptz not null default now(),
  constraint hospital_profile_single_row check (id = 1),
  constraint hospital_profile_name_check check (length(trim(name)) > 0),
  constraint hospital_profile_color_check check (brand_color ~ '^#[0-9a-fA-F]{6}$')
);

-- The Super Admin's other hospitals (each a separate Seva copy at its own address), listed
-- under "Switch hospital" in the menu. Only links: no data is shared between hospitals.
create table if not exists public.hospital_links (
  id          bigint generated always as identity primary key,
  name        text not null,
  url         text not null,
  sort_order  integer not null default 100,
  created_at  timestamptz not null default now(),
  constraint hospital_links_name_check check (length(trim(name)) between 1 and 80),
  constraint hospital_links_url_check check (url ~ '^https?://[^\s/$.?#][^\s]*$' and length(url) <= 300)
);

-- -----------------------------------------------------------------------------
-- Departments and care teams
-- -----------------------------------------------------------------------------

create table if not exists public.departments (
  id                  bigint generated always as identity primary key,
  name                text not null unique,
  description         text default '',
  default_doctor_fee  numeric(12, 2),
  active              boolean not null default true,
  created_at          timestamptz not null default now()
);

create table if not exists public.department_staff (
  department_id  bigint not null references public.departments (id) on delete cascade,
  staff_id       bigint not null references public.staff (id) on delete cascade,
  primary key (department_id, staff_id)
);

-- -----------------------------------------------------------------------------
-- Patients, care notes and tests
-- -----------------------------------------------------------------------------

create table if not exists public.patients (
  id                               bigint generated always as identity primary key,
  first_name                       text not null,
  last_name                        text not null,
  gender                           text default '',
  date_of_birth                    text default '',
  mobile_number                    text default '',
  email_address                    text default '',
  address                          text default '',
  id_card_type                     text default '',
  -- Aadhaar numbers are stored masked (XXXX XXXX 1234); see src/lib/aadhaar.ts.
  id_number                        text default '',
  emergency_contact_name           text default '',
  emergency_contact_number         text default '',
  -- Storage paths in the patient-files bucket. Aadhaar card images are never stored.
  id_card_images                   text[] not null default '{}',
  patient_photos                   text[] not null default '{}',
  condition                        text not null default 'Unassigned'
                                   check (condition in ('Critical', 'Medium', 'Low', 'Discharged', 'Unassigned')),
  assigned_staff_ids               bigint[] default '{}',
  admission_date                   text,
  referred_doctor_id               bigint references public.referring_doctors (id) on delete set null,
  reason_for_visit                 text,
  initial_observations_text        text,
  initial_observation_attachments  text[] not null default '{}',
  admission_condition              text default '',
  -- Department and care team, and the attending doctor's fee for the case.
  department_id                    bigint references public.departments (id) on delete set null,
  attending_doctor_id              bigint references public.staff (id) on delete set null,
  attending_nurse_id               bigint references public.staff (id) on delete set null,
  doctor_fee                       numeric(12, 2),
  doctor_fee_status                text not null default 'Pending',
  -- doctor_fee_payment_id and referral_fee_payment_id are added after payments below.
  -- Fee the hospital pays the referring doctor; basis records how a % fee was worked out.
  referral_fee                     numeric(12, 2),
  referral_fee_status              text not null default 'Pending',
  referral_fee_basis               jsonb,
  -- DPDP Act 2023: record of the patient's consent to processing their data.
  consent_given_at                 timestamptz not null,
  consent_version                  text not null,
  consent_recorded_by_staff_id     bigint references public.staff (id) on delete set null,
  created_at                       timestamptz not null default now(),
  updated_at                       timestamptz not null default now()
);

create table if not exists public.care_notes (
  id                     uuid primary key default gen_random_uuid(),
  patient_id             bigint not null references public.patients (id) on delete cascade,
  text                   text default '',
  staff_id               bigint references public.staff (id) on delete set null,
  staff_name             text,
  template_id            text,
  template_name          text,
  template_fields_data   jsonb,
  medications_mentioned  jsonb default '[]',
  attachments            text[] not null default '{}',
  created_at             timestamptz not null default now()
);

create table if not exists public.patient_tests (
  id                       uuid primary key default gen_random_uuid(),
  patient_id               bigint not null references public.patients (id) on delete cascade,
  test_type_id             text not null,
  test_type_name           text not null,
  date_performed           text not null,
  test_data                jsonb default '{}',
  overall_results          text,
  notes                    text,
  performed_by_staff_id    bigint references public.staff (id) on delete set null,
  performed_by_staff_name  text,
  attachments              text[] not null default '{}',
  created_at               timestamptz not null default now()
);

-- Tests asked for from the patient page. A request waits in the lab queue until a lab
-- technician takes it (or is chosen when it is made); recording the result links the test.
create table if not exists public.test_requests (
  id                       uuid primary key default gen_random_uuid(),
  patient_id               bigint not null references public.patients (id) on delete cascade,
  test_type_id             text not null,
  test_type_name           text not null,
  priority                 text not null default 'Routine' check (priority in ('Routine', 'Urgent')),
  notes                    text,
  status                   text not null default 'Requested'
                           check (status in ('Requested', 'In progress', 'Done', 'Cancelled')),
  requested_by_staff_id    bigint references public.staff (id) on delete set null,
  requested_by_staff_name  text,
  assigned_to_staff_id     bigint references public.staff (id) on delete set null,
  assigned_to_staff_name   text,
  test_id                  uuid references public.patient_tests (id) on delete set null,
  completed_at             timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Billing and payments
-- -----------------------------------------------------------------------------

create sequence if not exists public.bills_seq;
create table if not exists public.bills (
  id                       text primary key default 'BILL-' || lpad(nextval('public.bills_seq')::text, 3, '0'),
  patient_id               bigint not null references public.patients (id) on delete restrict,
  patient_name             text not null,
  bill_date                text not null,
  bill_type                text default '',
  items                    jsonb default '[]',
  total_amount             numeric(12, 2) default 0,
  payment_method           text default '',
  payment_status           text default '',
  notes                    text,
  attachments              text[] not null default '{}',
  payment_date             text,
  -- Who processed it: the person creating it, unless the Super Admin chose someone else.
  processed_by_staff_id    bigint references public.staff (id) on delete set null,
  processed_by_staff_name  text,
  created_at               timestamptz not null default now(),
  -- Real date for filtering, from bill_date (or the day it was created).
  billed_on                date generated always as
                           (coalesce(public.parse_dmy(bill_date), (created_at at time zone 'Asia/Kolkata')::date)) stored
);

create sequence if not exists public.payments_seq;
create table if not exists public.payments (
  id                      text primary key default 'PAY-' || lpad(nextval('public.payments_seq')::text, 3, '0'),
  payment_date            text not null,
  payment_type            text default '',
  payee_id                text,
  payee_name              text,
  payee_type              text,
  associated_patient_ids  bigint[] default '{}',
  description             text default '',
  amount                  numeric(12, 2) default 0,
  payment_method          text default '',
  transaction_id          text,
  notes                   text,
  purchased_medications   jsonb default '[]',
  purchased_materials     jsonb default '[]',
  -- Who processed it (shown as "Processed by"); same rule as bills.
  recorded_by_staff_id    bigint references public.staff (id) on delete set null,
  recorded_by_staff_name  text,
  created_at              timestamptz not null default now(),
  paid_on                 date generated always as
                          (coalesce(public.parse_dmy(payment_date), (created_at at time zone 'Asia/Kolkata')::date)) stored
);

-- The payments that settled a patient's doctor and referral fees.
alter table public.patients
  add column if not exists doctor_fee_payment_id   text references public.payments (id) on delete set null,
  add column if not exists referral_fee_payment_id text references public.payments (id) on delete set null;

-- Online payments through a payment provider (Razorpay, PhonePe, ...), ready for when one is
-- connected (see src/lib/payments). Rows are written only by the server, after the provider
-- confirms a payment; staff can see them.
create table if not exists public.payment_transactions (
  id                   uuid primary key default gen_random_uuid(),
  bill_id              text references public.bills (id) on delete set null,
  provider             text not null,               -- e.g. 'razorpay'
  provider_order_id    text not null,
  provider_payment_id  text,
  amount               numeric(12, 2) not null,
  currency             text not null default 'INR',
  status               text not null default 'created',
  method               text,                        -- as reported by the provider, e.g. 'upi', 'card'
  details              jsonb not null default '{}', -- the provider's reply (no card numbers or secrets)
  created_by_staff_id  bigint references public.staff (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint payment_transactions_status_check
    check (status in ('created', 'pending', 'paid', 'failed', 'refunded', 'cancelled')),
  constraint payment_transactions_order_unique unique (provider, provider_order_id)
);

-- -----------------------------------------------------------------------------
-- Inventory: every change to pharmacy and material stock, one row each
-- -----------------------------------------------------------------------------
-- Rows from bills and payments (source_type 'bill' / 'payment') are kept in step with them
-- by triggers: a pharmacy bill takes stock out, a Pharmacy or Material purchase payment
-- puts it in, and editing, cancelling or deleting them corrects the stock. Rows without a
-- source are entered on the Inventory page (opening stock, received, used, expired, counts).
-- Quantities are in the item's own unit (the unit its price is for); out is negative.

-- Medicines prescribed on the patient page, waiting for the pharmacy. items holds
-- {medicationId, medicationName, dosage, quantity}; dispensing makes the pharmacy bill.
create table if not exists public.pharmacy_orders (
  id                       uuid primary key default gen_random_uuid(),
  patient_id               bigint not null references public.patients (id) on delete cascade,
  care_note_id             uuid references public.care_notes (id) on delete set null,
  items                    jsonb not null default '[]',
  notes                    text,
  status                   text not null default 'Requested' check (status in ('Requested', 'Dispensed', 'Cancelled')),
  requested_by_staff_id    bigint references public.staff (id) on delete set null,
  requested_by_staff_name  text,
  dispensed_by_staff_id    bigint references public.staff (id) on delete set null,
  dispensed_by_staff_name  text,
  dispensed_at             timestamptz,
  bill_id                  text references public.bills (id) on delete set null,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

create table if not exists public.stock_movements (
  id                      bigint generated always as identity primary key,
  medication_id           text references public.medications (id) on delete cascade,
  material_id             text references public.materials (id) on delete cascade,
  quantity                numeric(12, 2) not null,
  unit_cost               numeric(12, 2),       -- purchase price per unit, for stock coming in
  reason                  text not null,
  source_type             text,
  source_id               text,
  moved_on                date not null default ((now() at time zone 'Asia/Kolkata')::date),
  note                    text,
  recorded_by_staff_id    bigint references public.staff (id) on delete set null,
  recorded_by_staff_name  text,
  created_at              timestamptz not null default now()
);

-- Supplier invoices and the batches of medicine they bring in. An invoice is the header (who
-- sent it, its number and date, cash or credit, the totals as printed); each of its lines is
-- one batch (batch number, expiry, manufacturer, HSN code, MRP, purchase rate, GST...).
-- A batch puts its quantity (bought plus free) into stock; pharmacy bills then take stock out
-- of batches, earliest expiry first, so every dispensed medicine can be traced to the
-- invoice it came from. Both tables are kept in step with stock by triggers below.
create sequence if not exists public.purchase_invoices_seq;
create table if not exists public.purchase_invoices (
  id                      text primary key default 'PINV-' || lpad(nextval('public.purchase_invoices_seq')::text, 4, '0'),
  vendor_id               text references public.vendors (id) on delete set null,
  vendor_name             text not null,                  -- as on the invoice (kept if the vendor is deleted)
  vendor_gstin            text default '',
  vendor_drug_licences    text default '',
  invoice_number          text not null,
  invoice_date            date not null,
  bill_type               text not null default 'Credit', -- Cash or Credit
  payment_status          text not null default 'Unpaid', -- whether we have paid the supplier
  paid_on                 date,
  sub_total               numeric(12, 2) not null default 0, -- lines before discount and tax
  discount_amount         numeric(12, 2) not null default 0,
  taxable_amount          numeric(12, 2) not null default 0,
  gst_amount              numeric(12, 2) not null default 0, -- CGST + SGST (or IGST)
  rounding                numeric(12, 2) not null default 0,
  total_amount            numeric(12, 2) not null default 0, -- net payable, as printed
  notes                   text,
  attachments             text[] not null default '{}',   -- storage paths of the invoice photos
  recorded_by_staff_id    bigint references public.staff (id) on delete set null,
  recorded_by_staff_name  text,
  created_at              timestamptz not null default now()
);

create table if not exists public.stock_batches (
  id                  bigint generated always as identity primary key,
  invoice_id          text not null references public.purchase_invoices (id) on delete cascade,
  medication_id       text not null references public.medications (id) on delete restrict,
  product_name        text not null,                      -- as printed on the invoice
  hsn_code            text default '',
  manufacturer        text default '',
  pack                text default '',                    -- e.g. 1's, 1*10, 2ML
  batch_no            text not null,
  expiry_date         date not null,                      -- last day of the printed month
  mrp                 numeric(12, 2),                     -- per unit
  quantity            numeric(12, 2) not null,            -- bought
  free_quantity       numeric(12, 2) not null default 0,  -- free with the purchase
  purchase_rate       numeric(12, 2) not null default 0,  -- per unit, before discount and tax
  discount_percent    numeric(6, 2) not null default 0,
  gst_percent         numeric(5, 2) not null default 0,
  line_amount         numeric(12, 2) not null default 0,  -- quantity x rate after discount, before tax
  unit_cost           numeric(12, 4) not null default 0,  -- line_amount over everything received (free included)
  -- Copied from the invoice so batches read without it (see stamp_stock_batch()).
  vendor_name         text,
  invoice_number      text,
  invoice_date        date,
  created_at          timestamptz not null default now()
);

alter table public.stock_movements add column if not exists batch_id bigint references public.stock_batches (id) on delete restrict;

-- -----------------------------------------------------------------------------
-- Duty roster and attendance
-- -----------------------------------------------------------------------------

-- A shift whose end_time is not after start_time ends the next day (equal = 24 hours).
create table if not exists public.staff_shifts (
  id            bigint generated always as identity primary key,
  staff_id      bigint not null references public.staff (id) on delete cascade,
  shift_date    date not null,
  start_time    time not null,
  end_time      time not null,
  shift_type    text not null default 'Custom',
  department_id bigint references public.departments (id) on delete set null,
  notes         text,
  created_at    timestamptz not null default now(),
  constraint staff_shifts_shift_type_check
    check (shift_type in ('Morning', 'Evening', 'Night', 'Day', 'On Call', 'Custom'))
);

-- Staff clock in and out with clock_in() / clock_out() (server time); Super Admin and
-- Admin can add or correct entries, which are then marked 'Manual'.
create table if not exists public.staff_attendance (
  id                   bigint generated always as identity primary key,
  staff_id             bigint not null references public.staff (id) on delete cascade,
  clock_in             timestamptz not null,
  clock_out            timestamptz,
  source               text not null default 'Manual',
  notes                text,
  recorded_by_staff_id bigint references public.staff (id) on delete set null,
  created_at           timestamptz not null default now(),
  constraint staff_attendance_source_check check (source in ('Clock', 'Manual')),
  constraint staff_attendance_times_check check (clock_out is null or clock_out > clock_in)
);

-- -----------------------------------------------------------------------------
-- Audit log (append-only)
-- -----------------------------------------------------------------------------

create table if not exists public.audit_log (
  id              uuid primary key default gen_random_uuid(),
  entity_type     text not null check (entity_type in ('patient', 'bill', 'payment', 'staff')),
  entity_id       text not null,
  action_type     text not null,
  change_details  text default '',
  staff_id        bigint references public.staff (id) on delete set null,
  staff_name      text,
  created_at      timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Bringing an older database up to date
--
-- Databases set up with the earlier step-by-step scripts already have the tables above,
-- so "create table if not exists" skipped them; these add whatever they are missing.
-- On a new database they change nothing.
-- -----------------------------------------------------------------------------

-- Very first version: one image path per record instead of lists.
alter table public.patients      add column if not exists id_card_images                  text[] not null default '{}';
alter table public.patients      add column if not exists patient_photos                  text[] not null default '{}';
alter table public.patients      add column if not exists initial_observation_attachments text[] not null default '{}';
alter table public.care_notes    add column if not exists attachments                     text[] not null default '{}';
alter table public.patient_tests add column if not exists attachments                     text[] not null default '{}';
alter table public.bills         add column if not exists attachments                     text[] not null default '{}';
-- The bill for a test (set when it is billed; cleared if that bill is deleted).
alter table public.patient_tests add column if not exists bill_id text references public.bills (id) on delete set null;
-- Test templates: the result parameters each test asks for (name, unit, normal range, ...),
-- and a copy of them on each result so it reads the same if the template changes later.
alter table public.medical_test_catalog add column if not exists fields jsonb not null default '[]';
-- No template is stored as null too (rows added together may send it as null).
alter table public.medical_test_catalog alter column fields drop not null;
alter table public.patient_tests add column if not exists result_fields jsonb;

-- Three prices on what the hospital sells: cost (paid to the vendor, for stock bought in),
-- list (quoted to the customer) and selling (after the discount; empty means the list price).
-- Tests and procedures usually have no cost. list_price / default_price stay the list price.
alter table public.medications         add column if not exists cost_price    numeric(12, 2);
alter table public.medications         add column if not exists selling_price numeric(12, 2);
-- Materials: what the latest vendor bill charged (cost_price) apart from the price typed by hand (list_price).
alter table public.materials          add column if not exists cost_price    numeric(12, 2);
alter table public.materials          add column if not exists hsn_code      text default '';
alter table public.medical_test_catalog add column if not exists cost_price    numeric(12, 2);
alter table public.medical_test_catalog add column if not exists selling_price numeric(12, 2);
-- The care note templates a medicine is for (any number). The "treatment" text stays the purpose shown in
-- lists: what was typed, or the linked template names when nothing was typed. Ids, not names, so a renamed
-- template stays linked; a deleted template simply stops matching.
alter table public.medications add column if not exists treatment_template_ids text[] not null default '{}';
-- Who makes it, its HSN code, and the most to keep in stock (reorder_level is the least).
alter table public.medications add column if not exists manufacturer text default '';
alter table public.medications add column if not exists hsn_code     text default '';
alter table public.medications add column if not exists max_level    numeric(12, 2);
-- Drug schedule: OTC, H, H1, H2 or X (empty: not recorded).
alter table public.medications add column if not exists drug_schedule text;
alter table public.medications drop constraint if exists medications_drug_schedule_check;
alter table public.medications add constraint medications_drug_schedule_check
  check (drug_schedule is null or drug_schedule in ('OTC', 'H', 'H1', 'H2', 'X'));
-- What kind of service a catalog entry is, which decides its bills' billing code.
alter table public.medical_test_catalog add column if not exists service_type text;
update public.medical_test_catalog
   set service_type = case when coalesce(category, '') || ' ' || name ~* '(imaging|radiolog|x-?ray|\mmri\M|\mct\M|ultrasound|sonograph|mammograph)'
                           then 'Radiology' else 'Lab Test' end
 where service_type is null;
alter table public.medical_test_catalog alter column service_type set default 'Lab Test';
alter table public.medical_test_catalog drop constraint if exists medical_test_catalog_service_type_check;
alter table public.medical_test_catalog add constraint medical_test_catalog_service_type_check
  check (service_type is null or service_type in ('Lab Test', 'Radiology', 'Procedure', 'Room'));

-- Billing codes: every bill gets a short code by kind (PHA pharmacy, LAB lab test, RAD
-- radiology, TRT treatment and consultation) that can be given to the pharmacist, the payment
-- collector or the accountant. Numbered separately for each kind; never changes.
-- A discount on the whole bill, shown to the patient as one amount. The database keeps it as a
-- share on each line (items[].discountAmount, with the line's total after it), so reports and
-- referral fees see what was really charged. discount_percent is set when it was entered as a %.
alter table public.bills add column if not exists discount_amount  numeric(12, 2) not null default 0;
alter table public.bills add column if not exists discount_percent numeric(6, 3);
alter table public.bills add column if not exists discount_reason  text;
alter table public.bills drop constraint if exists bills_discount_check;
alter table public.bills add constraint bills_discount_check
  check (discount_amount >= 0 and (discount_percent is null or (discount_percent >= 0 and discount_percent <= 100)));
-- A discount above these limits (in rupees, or as a % of the bill) needs the Super Admin's
-- approval before the bill can be paid (set on the Hospital Profile page).
alter table public.hospital_profile add column if not exists discount_limit_amount  numeric(12, 2) not null default 10000;
alter table public.hospital_profile add column if not exists discount_limit_percent numeric(5, 2)  not null default 20;
alter table public.bills add column if not exists discount_status        text not null default 'None';
alter table public.bills add column if not exists discount_decided_by    bigint references public.staff (id) on delete set null;
alter table public.bills add column if not exists discount_decided_at    timestamptz;
alter table public.bills add column if not exists discount_decision_note text;
alter table public.bills drop constraint if exists bills_discount_status_check;
alter table public.bills add constraint bills_discount_status_check
  check (discount_status in ('None', 'Pending', 'Approved', 'Rejected'));
create index if not exists bills_discount_pending_idx on public.bills (created_at) where discount_status = 'Pending';

-- Notifications: one row per person to tell, written only by the database's triggers (below)
-- when something happens that concerns them. People read and clear their own.
create table if not exists public.notifications (
  id                  bigint generated always as identity primary key,
  recipient_staff_id  bigint not null references public.staff (id) on delete cascade,
  kind                text not null,
  title               text not null,
  body                text,
  link                text,   -- the page in the app that it is about
  created_at          timestamptz not null default now(),
  read_at             timestamptz
);
create index if not exists notifications_recipient_idx on public.notifications (recipient_staff_id, created_at desc);
create index if not exists notifications_unread_idx on public.notifications (recipient_staff_id) where read_at is null;
alter table public.bills add column if not exists bill_category text;
alter table public.bills add column if not exists billing_code  text;
create sequence if not exists public.billing_code_pha_seq;
create sequence if not exists public.billing_code_lab_seq;
create sequence if not exists public.billing_code_rad_seq;
create sequence if not exists public.billing_code_bed_seq;
create sequence if not exists public.billing_code_vis_seq;
create sequence if not exists public.billing_code_trt_seq;
-- Medical history, kept on the patient and shown at the top of the patient page.
alter table public.patients add column if not exists patient_type         text;
alter table public.patients add column if not exists allergies           text;
alter table public.patients add column if not exists chronic_conditions  text;
alter table public.patients add column if not exists past_history        text;
alter table public.patients add column if not exists family_history      text;
alter table public.patients add column if not exists home_medications    text;
do $$
declare
  moves constant text[][] := array[
    array['patients', 'id_card_image_path', 'id_card_images'],
    array['patients', 'patient_photo_path', 'patient_photos'],
    array['patients', 'initial_observation_attachment_path', 'initial_observation_attachments'],
    array['care_notes', 'attachment_path', 'attachments'],
    array['patient_tests', 'attachment_path', 'attachments'],
    array['bills', 'attachment_path', 'attachments']
  ];
  move text[];
begin
  foreach move slice 1 in array moves loop
    if exists (select 1 from information_schema.columns
               where table_schema = 'public' and table_name = move[1] and column_name = move[2]) then
      execute format(
        'update public.%1$I set %3$I = array_append(%3$I, %2$I) where %2$I is not null and not (%2$I = any (%3$I))',
        move[1], move[2], move[3]);
      execute format('alter table public.%I drop column %I', move[1], move[2]);
    end if;
  end loop;
end
$$;

alter table public.referring_doctors
  add column if not exists default_referral_fee     numeric(12, 2),
  add column if not exists default_referral_percent numeric(5, 2);

alter table public.patients
  add column if not exists department_id         bigint references public.departments (id) on delete set null,
  add column if not exists attending_doctor_id   bigint references public.staff (id) on delete set null,
  add column if not exists attending_nurse_id    bigint references public.staff (id) on delete set null,
  add column if not exists doctor_fee            numeric(12, 2),
  add column if not exists doctor_fee_status     text not null default 'Pending',
  add column if not exists referral_fee          numeric(12, 2),
  add column if not exists referral_fee_status   text not null default 'Pending',
  add column if not exists referral_fee_basis    jsonb;

alter table public.hospital_profile add column if not exists disabled_modules text[] not null default '{}';
-- Which roles carry out each department's duties (see responsible()); {} uses the defaults.
alter table public.hospital_profile add column if not exists responsibilities jsonb not null default '{}';
-- Which roles may open each page, where the hospital changed it ({} uses the defaults).
alter table public.hospital_profile add column if not exists page_access jsonb not null default '{}';

-- A payment method collected online names its provider (e.g. "UPI (online)" -> 'razorpay').
alter table public.payment_methods add column if not exists gateway text;

alter table public.bills
  add column if not exists processed_by_staff_id   bigint references public.staff (id) on delete set null,
  add column if not exists processed_by_staff_name text,
  add column if not exists billed_on date generated always as
    (coalesce(public.parse_dmy(bill_date), (created_at at time zone 'Asia/Kolkata')::date)) stored;
alter table public.payments
  add column if not exists paid_on date generated always as
    (coalesce(public.parse_dmy(payment_date), (created_at at time zone 'Asia/Kolkata')::date)) stored;

-- Who processed existing bills, from the audit trail (only fills in blanks).
update public.bills b
   set processed_by_staff_id = first_entry.staff_id,
       processed_by_staff_name = first_entry.staff_name
  from (
    select distinct on (entity_id) entity_id, staff_id, staff_name
    from public.audit_log
    where entity_type = 'bill' and staff_id is not null
    order by entity_id, created_at
  ) first_entry
 where b.processed_by_staff_id is null and first_entry.entity_id = b.id;

-- Replaced by financial_summary(text, date, date) below.
drop function if exists public.financial_summary(text);

-- Each person's language for the app (English or Telugu).
alter table public.staff add column if not exists preferred_language text not null default 'en';

-- Inventory: reorder levels.
alter table public.medications add column if not exists reorder_level numeric(12, 2);
alter table public.materials   add column if not exists reorder_level numeric(12, 2);

-- -----------------------------------------------------------------------------
-- Constraints (named, so they can be re-applied)
-- -----------------------------------------------------------------------------

alter table public.patients drop constraint if exists patients_patient_type_check;
alter table public.patients add constraint patients_patient_type_check
  check (patient_type is null or patient_type in ('Inpatient', 'Outpatient', 'Other'));
alter table public.patients drop constraint if exists patients_doctor_fee_status_check;
alter table public.patients add constraint patients_doctor_fee_status_check
  check (doctor_fee_status in ('Pending', 'Paid'));
alter table public.patients drop constraint if exists patients_referral_fee_status_check;
alter table public.patients add constraint patients_referral_fee_status_check
  check (referral_fee_status in ('Pending', 'Paid'));
alter table public.referring_doctors drop constraint if exists referring_doctors_default_referral_percent_check;
alter table public.referring_doctors add constraint referring_doctors_default_referral_percent_check
  check (default_referral_percent is null or (default_referral_percent >= 0 and default_referral_percent <= 100));
alter table public.staff drop constraint if exists staff_preferred_language_check;
alter table public.staff add constraint staff_preferred_language_check check (preferred_language in ('en', 'te'));
alter table public.stock_movements drop constraint if exists stock_movements_item_check;
alter table public.stock_movements add constraint stock_movements_item_check
  check ((medication_id is null) <> (material_id is null));
alter table public.stock_movements drop constraint if exists stock_movements_reason_check;
alter table public.stock_movements add constraint stock_movements_reason_check
  check (reason in ('purchase', 'received', 'opening', 'dispensed', 'used', 'expired', 'adjustment', 'patient_return', 'vendor_return'));
alter table public.stock_movements drop constraint if exists stock_movements_source_check;
alter table public.stock_movements add constraint stock_movements_source_check
  check (source_type is null or (source_type in ('bill', 'payment', 'invoice', 'return') and source_id is not null));
alter table public.purchase_invoices drop constraint if exists purchase_invoices_bill_type_check;
alter table public.purchase_invoices add constraint purchase_invoices_bill_type_check check (bill_type in ('Cash', 'Credit'));
alter table public.purchase_invoices drop constraint if exists purchase_invoices_payment_status_check;
alter table public.purchase_invoices add constraint purchase_invoices_payment_status_check check (payment_status in ('Paid', 'Unpaid'));
alter table public.stock_batches drop constraint if exists stock_batches_quantities_check;
alter table public.stock_batches add constraint stock_batches_quantities_check
  check (quantity >= 0 and free_quantity >= 0 and quantity + free_quantity > 0 and purchase_rate >= 0
         and discount_percent between 0 and 100 and gst_percent between 0 and 100 and (mrp is null or mrp >= 0));
alter table public.stock_movements drop constraint if exists stock_movements_quantity_check;
alter table public.stock_movements add constraint stock_movements_quantity_check check (quantity <> 0);
alter table public.medications drop constraint if exists medications_reorder_level_check;
alter table public.medications add constraint medications_reorder_level_check check (reorder_level is null or reorder_level >= 0);
alter table public.medications drop constraint if exists medications_max_level_check;
alter table public.medications add constraint medications_max_level_check check (max_level is null or max_level >= 0);
alter table public.materials drop constraint if exists materials_reorder_level_check;
alter table public.materials add constraint materials_reorder_level_check check (reorder_level is null or reorder_level >= 0);

-- -----------------------------------------------------------------------------
-- Indexes: foreign keys used in lookups and joins, and the filters the screens use
-- -----------------------------------------------------------------------------

-- Notes by patient, newest first (patient page, and the dashboard's "latest note").
create index if not exists care_notes_patient_created_idx on public.care_notes (patient_id, created_at desc);
drop index if exists public.care_notes_patient_id_idx;  -- covered by the index above
create index if not exists patient_tests_patient_id_idx on public.patient_tests (patient_id);
create index if not exists department_staff_staff_id_idx on public.department_staff (staff_id);
create index if not exists patients_department_id_idx on public.patients (department_id);
create index if not exists patients_attending_doctor_id_idx on public.patients (attending_doctor_id);
create index if not exists patients_referred_doctor_id_idx on public.patients (referred_doctor_id);
-- Dashboard: patients in care, and those discharged recently.
create index if not exists patients_condition_updated_idx on public.patients (condition, updated_at);
create index if not exists patients_doctor_fee_payment_idx on public.patients (doctor_fee_payment_id) where doctor_fee_payment_id is not null;
create index if not exists patients_referral_fee_payment_idx on public.patients (referral_fee_payment_id) where referral_fee_payment_id is not null;
create index if not exists bills_patient_id_idx on public.bills (patient_id);
create index if not exists bills_billed_on_idx on public.bills (billed_on);
create index if not exists bills_payment_method_idx on public.bills (payment_method);
create index if not exists bills_processed_by_idx on public.bills (processed_by_staff_id);
create index if not exists payments_paid_on_idx on public.payments (paid_on);
create index if not exists payments_payment_method_idx on public.payments (payment_method);
create index if not exists payments_recorded_by_idx on public.payments (recorded_by_staff_id);
create index if not exists staff_shifts_date_idx on public.staff_shifts (shift_date);
create index if not exists staff_shifts_staff_date_idx on public.staff_shifts (staff_id, shift_date);
create index if not exists staff_attendance_clock_in_idx on public.staff_attendance (clock_in);
-- At most one open (not clocked out) entry per person.
create unique index if not exists staff_attendance_one_open_idx on public.staff_attendance (staff_id) where clock_out is null;
create index if not exists audit_log_entity_idx on public.audit_log (entity_type, entity_id);
create index if not exists payment_transactions_bill_idx on public.payment_transactions (bill_id);
create index if not exists stock_movements_medication_idx on public.stock_movements (medication_id, created_at desc) where medication_id is not null;
create index if not exists stock_movements_material_idx on public.stock_movements (material_id, created_at desc) where material_id is not null;
-- No repeats of reference data. Each index is skipped (with a notice) if the data already holds
-- duplicates, so this file can still be re-run; clean the duplicates up, then run it again.
-- One person is registered once: the same mobile number (last 10 digits) and the same ID number
-- (spaces and case ignored; Aadhaar is kept as its last four digits). Family members can share a
-- mobile number, because each has an ID of their own.
do $$ begin create unique index if not exists patients_person_idx on public.patients (
    right(regexp_replace(coalesce(mobile_number, ''), '\D', '', 'g'), 10),
    lower(regexp_replace(coalesce(id_number, ''), '\s', '', 'g')))
  where length(regexp_replace(coalesce(mobile_number, ''), '\D', '', 'g')) >= 10 and trim(coalesce(id_number, '')) <> '';
exception when unique_violation then raise notice 'patients_person_idx skipped: duplicate patients exist'; end $$;
do $$ begin create unique index if not exists vendors_name_idx on public.vendors (lower(trim(name)));
exception when unique_violation then raise notice 'vendors_name_idx skipped: duplicate vendor names exist'; end $$;
do $$ begin create unique index if not exists vendors_gstin_idx on public.vendors (upper(trim(gstin))) where coalesce(trim(gstin), '') <> '';
exception when unique_violation then raise notice 'vendors_gstin_idx skipped: duplicate GSTINs exist'; end $$;
do $$ begin create unique index if not exists medications_name_idx on public.medications (lower(trim(name)), lower(trim(coalesce(unit_of_measure, ''))));
exception when unique_violation then raise notice 'medications_name_idx skipped: duplicate medicines exist'; end $$;
do $$ begin create unique index if not exists materials_name_idx on public.materials (lower(trim(name)));
exception when unique_violation then raise notice 'materials_name_idx skipped: duplicate materials exist'; end $$;
do $$ begin create unique index if not exists medical_test_catalog_name_idx on public.medical_test_catalog (lower(trim(name)), lower(trim(coalesce(category, ''))));
exception when unique_violation then raise notice 'medical_test_catalog_name_idx skipped: duplicate tests exist'; end $$;
do $$ begin create unique index if not exists referring_doctors_name_idx on public.referring_doctors (lower(trim(name)), trim(coalesce(phone_number, '')));
exception when unique_violation then raise notice 'referring_doctors_name_idx skipped: duplicate referring doctors exist'; end $$;
create unique index if not exists stock_batches_batch_idx on public.stock_batches (invoice_id, medication_id, lower(trim(batch_no)));
create unique index if not exists purchase_invoices_number_idx on public.purchase_invoices (lower(trim(vendor_name)), lower(trim(invoice_number)));
create index if not exists purchase_invoices_date_idx on public.purchase_invoices (invoice_date desc);
create index if not exists stock_batches_invoice_idx on public.stock_batches (invoice_id);
create index if not exists stock_batches_medication_idx on public.stock_batches (medication_id, expiry_date);
create index if not exists stock_movements_batch_idx on public.stock_movements (batch_id) where batch_id is not null;
create index if not exists stock_movements_source_idx on public.stock_movements (source_type, source_id) where source_type is not null;
create index if not exists test_requests_open_idx on public.test_requests (created_at) where status in ('Requested', 'In progress');
create index if not exists test_requests_patient_idx on public.test_requests (patient_id, created_at desc);
create index if not exists pharmacy_orders_open_idx on public.pharmacy_orders (created_at) where status = 'Requested';
create index if not exists pharmacy_orders_patient_idx on public.pharmacy_orders (patient_id, created_at desc);

-- -----------------------------------------------------------------------------
-- Triggers
-- -----------------------------------------------------------------------------

-- Audit entries: who made the change comes from the session, never from the client.
-- Trusted server code using the service-role key (e.g. /api/staff) supplies it.
create or replace function public.audit_log_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.role() is distinct from 'service_role' then
    new.staff_id := public.current_staff_id();
    new.staff_name := (select name from public.staff where id = new.staff_id);
  end if;
  new.created_at := now();
  return new;
end
$$;
drop trigger if exists audit_log_stamp on public.audit_log;
create trigger audit_log_stamp before insert on public.audit_log
  for each row execute function public.audit_log_stamp();

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end
$$;
drop trigger if exists patients_touch on public.patients;
create trigger patients_touch before update on public.patients
  for each row execute function public.touch_updated_at();

-- Only finance roles may set or settle doctor and referral fees.
create or replace function public.guard_doctor_fee() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.role() is distinct from 'service_role'
     and (new.doctor_fee is distinct from old.doctor_fee
          or new.doctor_fee_status is distinct from old.doctor_fee_status
          or new.doctor_fee_payment_id is distinct from old.doctor_fee_payment_id
          or new.referral_fee is distinct from old.referral_fee
          or new.referral_fee_basis is distinct from old.referral_fee_basis
          or new.referral_fee_status is distinct from old.referral_fee_status
          or new.referral_fee_payment_id is distinct from old.referral_fee_payment_id)
     and not public.has_role(array['Super Admin', 'Accounts']) then
    raise exception 'Only Super Admin, Admin or Accounts staff can change doctor or referral fees.';
  end if;
  return new;
end
$$;
drop trigger if exists patients_guard_doctor_fee on public.patients;
create trigger patients_guard_doctor_fee before update on public.patients
  for each row execute function public.guard_doctor_fee();

create or replace function public.guard_doctor_fee_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.role() is distinct from 'service_role'
     and (new.doctor_fee is not null or new.doctor_fee_status = 'Paid' or new.doctor_fee_payment_id is not null
          or new.referral_fee is not null or new.referral_fee_basis is not null
          or new.referral_fee_status = 'Paid' or new.referral_fee_payment_id is not null)
     and not public.has_role(array['Super Admin', 'Accounts']) then
    raise exception 'Only Super Admin, Admin or Accounts staff can set doctor or referral fees.';
  end if;
  return new;
end
$$;
drop trigger if exists patients_guard_doctor_fee_insert on public.patients;
create trigger patients_guard_doctor_fee_insert before insert on public.patients
  for each row execute function public.guard_doctor_fee_insert();

-- Who processed a bill or payment: staff are recorded as themselves unless the Super Admin
-- assigns someone else; the stored name always comes from the staff table.
create or replace function public.stamp_processed_by() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  me bigint := public.current_staff_id();
  is_super boolean := public.has_role(array['Super Admin']);
  new_id bigint;
  old_id bigint;
begin
  if tg_table_name = 'bills' then
    new_id := new.processed_by_staff_id;
    old_id := case when tg_op = 'UPDATE' then old.processed_by_staff_id end;
  else
    new_id := new.recorded_by_staff_id;
    old_id := case when tg_op = 'UPDATE' then old.recorded_by_staff_id end;
  end if;

  if auth.role() is distinct from 'service_role' then
    if tg_op = 'INSERT' then
      if new_id is null then
        new_id := me;
      elsif new_id is distinct from me and not is_super then
        raise exception 'Only the Super Admin can record a bill or payment as processed by someone else.';
      end if;
    elsif new_id is distinct from old_id and not is_super then
      raise exception 'Only the Super Admin can change who processed a bill or payment.';
    end if;
  end if;

  if tg_table_name = 'bills' then
    new.processed_by_staff_id := new_id;
    new.processed_by_staff_name := (select name from public.staff where id = new_id);
  else
    new.recorded_by_staff_id := new_id;
    new.recorded_by_staff_name := coalesce((select name from public.staff where id = new_id), new.recorded_by_staff_name);
  end if;
  return new;
end
$$;
drop trigger if exists bills_stamp_processed_by on public.bills;
create trigger bills_stamp_processed_by before insert or update on public.bills
  for each row execute function public.stamp_processed_by();
drop trigger if exists payments_stamp_processed_by on public.payments;
create trigger payments_stamp_processed_by before insert or update on public.payments
  for each row execute function public.stamp_processed_by();

-- Renaming a payment method renames it on the bills and payments that used it.
create or replace function public.rename_payment_method() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.name is distinct from old.name then
    update public.bills set payment_method = new.name where payment_method = old.name;
    update public.payments set payment_method = new.name where payment_method = old.name;
  end if;
  return new;
end
$$;
drop trigger if exists payment_methods_rename on public.payment_methods;
create trigger payment_methods_rename after update of name on public.payment_methods
  for each row execute function public.rename_payment_method();

-- Attendance written directly (not through clock_in/clock_out) is a manual correction.
create or replace function public.stamp_staff_attendance() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('seva.clock', true), '') = 'on' then
    new.source := 'Clock';
  elsif auth.role() is distinct from 'service_role' then
    new.source := 'Manual';
    new.recorded_by_staff_id := public.current_staff_id();
  end if;
  return new;
end
$$;
drop trigger if exists staff_attendance_stamp on public.staff_attendance;
create trigger staff_attendance_stamp before insert or update on public.staff_attendance
  for each row execute function public.stamp_staff_attendance();

create or replace function public.touch_hospital_profile() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  new.configured_at := coalesce(old.configured_at, now());
  return new;
end
$$;
drop trigger if exists hospital_profile_touch on public.hospital_profile;
create trigger hospital_profile_touch before update on public.hospital_profile
  for each row execute function public.touch_hospital_profile();

-- Inventory: pharmacy bills take stock out. A bill item counts against a pharmacy item
-- when it carries that item's id, or (older bills, typed names) has exactly its name.
-- An item may also carry the batches it was given from (item.batches: [{batchId, quantity}],
-- chosen when the pharmacy dispenses, earliest expiry first): those quantities come out of
-- their batches; whatever is left of the item (or all of it, on older bills) comes out of
-- the medicine without a batch. Cancelled bills take nothing. Re-run whenever the bill's
-- items, type, status or date change.
create or replace function public.sync_bill_stock() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  item jsonb;
  bt jsonb;
  med_id text;
  qty numeric;
  remaining numeric;
  take numeric;
  batch bigint;
  loose jsonb := '{}';  -- medicine id -> quantity not taken from a recorded batch
  note text;
begin
  if tg_op = 'UPDATE' and current_setting('seva.stock_resync', true) is distinct from 'on'
     and old.items is not distinct from new.items
     and old.bill_type is not distinct from new.bill_type
     and (old.payment_status = 'Cancelled') is not distinct from (new.payment_status = 'Cancelled')
     and old.billed_on is not distinct from new.billed_on
     and old.patient_name is not distinct from new.patient_name then
    return new;
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    delete from public.stock_movements where source_type = 'bill' and source_id = old.id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.bill_type = 'Pharmacy' and coalesce(new.payment_status, '') <> 'Cancelled' then
    note := 'Bill ' || new.id || ' · ' || new.patient_name;
    for item in select value from jsonb_array_elements(case when jsonb_typeof(new.items) = 'array' then new.items else '[]'::jsonb end) loop
      qty := case when item->>'quantity' ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*$' then (item->>'quantity')::numeric else 0 end;
      select m.id into med_id from public.medications m
      where m.id = item->>'medicationId' or lower(trim(m.name)) = lower(trim(item->>'description'))
      order by (m.id = item->>'medicationId') desc nulls last, m.id
      limit 1;
      if med_id is null or qty = 0 then continue; end if;
      remaining := qty;
      if qty > 0 and jsonb_typeof(item->'batches') = 'array' then
        for bt in select value from jsonb_array_elements(item->'batches') loop
          exit when remaining <= 0;
          batch := case when bt->>'batchId' ~ '^[0-9]+$' then (bt->>'batchId')::bigint end;
          take := least(case when bt->>'quantity' ~ '^\s*[0-9]+(\.[0-9]+)?\s*$' then (bt->>'quantity')::numeric else 0 end, remaining);
          -- A batch gives only what it still holds (locked, so two bills cannot both take the last of it),
          -- and a new bill cannot use an expired batch. Whatever a batch cannot give comes out loose.
          if batch is not null and take > 0
             and exists (select 1 from public.stock_batches sb where sb.id = batch and sb.medication_id = med_id
                         and (tg_op = 'UPDATE' or sb.expiry_date >= current_date) for update) then
            take := least(take, greatest((select coalesce(sum(x.quantity), 0) from public.stock_movements x where x.batch_id = batch), 0));
            if take > 0 then
              insert into public.stock_movements
                (medication_id, batch_id, quantity, reason, source_type, source_id, moved_on, note, recorded_by_staff_id, recorded_by_staff_name)
              values (med_id, batch, -take, 'dispensed', 'bill', new.id, new.billed_on, note, new.processed_by_staff_id, new.processed_by_staff_name);
              remaining := remaining - take;
            end if;
          end if;
        end loop;
      end if;
      if remaining <> 0 then
        loose := jsonb_set(loose, array[med_id], to_jsonb(coalesce((loose->>med_id)::numeric, 0) + remaining));
      end if;
    end loop;
    insert into public.stock_movements
      (medication_id, quantity, reason, source_type, source_id, moved_on, note, recorded_by_staff_id, recorded_by_staff_name)
    select l.key, -(l.value)::numeric, 'dispensed', 'bill', new.id, new.billed_on, note, new.processed_by_staff_id, new.processed_by_staff_name
    from jsonb_each_text(loose) l
    where (l.value)::numeric <> 0;
  end if;
  return coalesce(new, old);
end
$$;
drop trigger if exists bills_sync_stock on public.bills;
create trigger bills_sync_stock after insert or update or delete on public.bills
  for each row execute function public.sync_bill_stock();

-- Inventory: Pharmacy and Material purchase payments put stock in, at the price paid.
create or replace function public.sync_payment_stock() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and current_setting('seva.stock_resync', true) is distinct from 'on'
     and old.purchased_medications is not distinct from new.purchased_medications
     and old.purchased_materials is not distinct from new.purchased_materials
     and old.payment_type is not distinct from new.payment_type
     and old.paid_on is not distinct from new.paid_on
     and old.payee_name is not distinct from new.payee_name then
    return new;
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    delete from public.stock_movements where source_type = 'payment' and source_id = old.id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    insert into public.stock_movements
      (medication_id, material_id, quantity, unit_cost, reason, source_type, source_id, moved_on, note,
       recorded_by_staff_id, recorded_by_staff_name)
    select case when line.kind = 'medication' then line.item_id end,
           case when line.kind = 'material' then line.item_id end,
           line.qty, line.cost, 'purchase', 'payment', new.id, new.paid_on,
           'Payment ' || new.id || coalesce(' · ' || nullif(new.payee_name, ''), ''),
           new.recorded_by_staff_id, new.recorded_by_staff_name
    from (
      select 'medication' as kind, item->>'medicationId' as item_id, item
      from jsonb_array_elements(case when new.payment_type = 'Pharmacy' and jsonb_typeof(new.purchased_medications) = 'array'
                                     then new.purchased_medications else '[]'::jsonb end) item
      union all
      select 'material', item->>'materialId', item
      from jsonb_array_elements(case when new.payment_type = 'Material' and jsonb_typeof(new.purchased_materials) = 'array'
                                     then new.purchased_materials else '[]'::jsonb end) item
    ) raw
    cross join lateral (
      select raw.kind, raw.item_id,
             case when raw.item->>'quantityPurchased' ~ '^\s*[0-9]+(\.[0-9]+)?\s*$'
                  then (raw.item->>'quantityPurchased')::numeric else 0 end as qty,
             coalesce(case when raw.item->>'unitPriceAtPurchase' ~ '^\s*[0-9]+(\.[0-9]+)?\s*$' then (raw.item->>'unitPriceAtPurchase')::numeric end,
                      case when raw.item->>'listPriceSnapshot' ~ '^\s*[0-9]+(\.[0-9]+)?\s*$' then (raw.item->>'listPriceSnapshot')::numeric end) as cost
    ) line
    where line.qty > 0
      and ((line.kind = 'medication' and exists (select 1 from public.medications m where m.id = line.item_id))
        or (line.kind = 'material' and exists (select 1 from public.materials m where m.id = line.item_id)));
  end if;
  return coalesce(new, old);
end
$$;
drop trigger if exists payments_sync_stock on public.payments;
create trigger payments_sync_stock after insert or update or delete on public.payments
  for each row execute function public.sync_payment_stock();

-- Entries made on the Inventory page are recorded as the person making them.
create or replace function public.stamp_stock_movement() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.source_type is null and auth.role() is distinct from 'service_role' then
    new.recorded_by_staff_id := public.current_staff_id();
    new.recorded_by_staff_name := (select name from public.staff where id = new.recorded_by_staff_id);
    new.unit_cost := case when new.quantity > 0 then new.unit_cost end;
  end if;
  return new;
end
$$;
drop trigger if exists stock_movements_stamp on public.stock_movements;
create trigger stock_movements_stamp before insert on public.stock_movements
  for each row execute function public.stamp_stock_movement();

-- Supplier invoices: who recorded one, and tidy values.
create or replace function public.stamp_purchase_invoice() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and auth.role() is distinct from 'service_role' then
    new.recorded_by_staff_id := public.current_staff_id();
    new.recorded_by_staff_name := (select name from public.staff where id = new.recorded_by_staff_id);
  end if;
  new.vendor_name := trim(new.vendor_name);
  new.invoice_number := trim(new.invoice_number);
  new.paid_on := case when new.payment_status = 'Paid' then coalesce(new.paid_on, (now() at time zone 'Asia/Kolkata')::date) end;
  return new;
end
$$;
drop trigger if exists purchase_invoices_stamp on public.purchase_invoices;
create trigger purchase_invoices_stamp before insert or update on public.purchase_invoices
  for each row execute function public.stamp_purchase_invoice();

-- Changing an invoice's supplier, number or date updates its batches (and so their stock rows).
create or replace function public.refresh_invoice_batches() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.stock_batches set invoice_id = invoice_id where invoice_id = new.id;
  return new;
end
$$;
drop trigger if exists purchase_invoices_refresh_batches on public.purchase_invoices;
create trigger purchase_invoices_refresh_batches after update on public.purchase_invoices
  for each row when (old.vendor_name is distinct from new.vendor_name
                     or old.invoice_number is distinct from new.invoice_number
                     or old.invoice_date is distinct from new.invoice_date)
  execute function public.refresh_invoice_batches();

-- A batch's amounts are worked out here, never trusted from the browser. It cannot be changed
-- to less than has already been given out of it, nor moved to another medicine.
create or replace function public.stamp_stock_batch() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  out_qty numeric;
begin
  select i.vendor_name, i.invoice_number, i.invoice_date into new.vendor_name, new.invoice_number, new.invoice_date
  from public.purchase_invoices i where i.id = new.invoice_id;
  new.batch_no := trim(new.batch_no);
  new.line_amount := round(new.quantity * new.purchase_rate * (1 - new.discount_percent / 100), 2);
  new.unit_cost := round(new.line_amount / (new.quantity + new.free_quantity), 4);
  if tg_op = 'UPDATE' then
    select coalesce(sum(quantity), 0) into out_qty from public.stock_movements
    where batch_id = new.id and source_type is distinct from 'invoice';
    if new.medication_id is distinct from old.medication_id and out_qty <> 0 then
      raise exception 'Part of batch % has already been given out, so its medicine cannot be changed.', old.batch_no;
    end if;
    if new.quantity + new.free_quantity + out_qty < 0 then
      raise exception 'Batch % has already had % given out, so its quantity cannot be less than that.', old.batch_no, -out_qty;
    end if;
  end if;
  return new;
end
$$;
drop trigger if exists stock_batches_stamp on public.stock_batches;
create trigger stock_batches_stamp before insert or update on public.stock_batches
  for each row execute function public.stamp_stock_batch();

-- A batch's quantity is a stock-in row (source 'invoice'), kept in step with it.
create or replace function public.sync_batch_stock() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    delete from public.stock_movements where batch_id = old.id and source_type = 'invoice';
  end if;
  insert into public.stock_movements
    (medication_id, batch_id, quantity, unit_cost, reason, source_type, source_id, moved_on, note, recorded_by_staff_id, recorded_by_staff_name)
  select new.medication_id, new.id, new.quantity + new.free_quantity, new.unit_cost, 'purchase', 'invoice', new.invoice_id, i.invoice_date,
         'Invoice ' || i.invoice_number || ' · ' || i.vendor_name, i.recorded_by_staff_id, i.recorded_by_staff_name
  from public.purchase_invoices i where i.id = new.invoice_id;
  return new;
end
$$;
drop trigger if exists stock_batches_sync_stock on public.stock_batches;
create trigger stock_batches_sync_stock after insert or update on public.stock_batches
  for each row execute function public.sync_batch_stock();

-- Deleting a batch (or its invoice) takes its stock-in back out, unless some was given out.
create or replace function public.remove_batch_stock() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.stock_movements where batch_id = old.id and source_type is distinct from 'invoice') then
    raise exception 'Batch % (invoice %) cannot be removed: medicine from it has already been given out.', old.batch_no, old.invoice_number;
  end if;
  delete from public.stock_movements where batch_id = old.id;
  return old;
end
$$;
drop trigger if exists stock_batches_remove_stock on public.stock_batches;
create trigger stock_batches_remove_stock before delete on public.stock_batches
  for each row execute function public.remove_batch_stock();

-- Stock left in each batch, and what was dispensed from which batch. security_invoker: the
-- viewer's own access to bills and stock applies.
create or replace view public.stock_batch_summary with (security_invoker = true) as
select sb.id, sb.invoice_id, sb.medication_id, m.name as medication_name, sb.product_name, sb.hsn_code, sb.manufacturer, sb.pack,
       sb.batch_no, sb.expiry_date, sb.mrp, sb.quantity, sb.free_quantity, sb.purchase_rate, sb.discount_percent, sb.gst_percent,
       sb.line_amount, sb.unit_cost, sb.vendor_name, sb.invoice_number, sb.invoice_date,
       coalesce((select sum(x.quantity) from public.stock_movements x where x.batch_id = sb.id), 0) as remaining
from public.stock_batches sb
join public.medications m on m.id = sb.medication_id;

-- One row per medicine given on a pharmacy bill, per batch it came from, read from the stock
-- rows the bill made (so it always agrees with stock). Quantities from before batches were
-- recorded show without a batch. Prices come from the bill's line for that medicine.
-- (dropped first: a later block adds columns to it, and a view cannot lose columns when this runs again)
drop view if exists public.pharmacy_dispensed_report;
create or replace view public.pharmacy_dispensed_report with (security_invoker = true) as
select b.id as bill_id, b.billing_code, b.billed_on as dispensed_on, b.patient_id, b.patient_name, b.payment_status,
       b.processed_by_staff_name as dispensed_by,
       sm.medication_id, coalesce(it.item->>'description', med.name) as medicine, coalesce(it.item->>'drugSchedule', '') as drug_schedule,
       -sm.quantity as quantity,
       case when it.item->>'unitPrice' ~ '^-?[0-9.]+$' then (it.item->>'unitPrice')::numeric end as selling_price,
       case when it.item->>'originalUnitPrice' ~ '^-?[0-9.]+$' then (it.item->>'originalUnitPrice')::numeric end as list_price,
       sb.id as batch_id, sb.batch_no, sb.expiry_date, sb.manufacturer, sb.hsn_code, sb.pack, sb.mrp, sb.gst_percent,
       sb.purchase_rate, sb.vendor_name as supplier, sb.invoice_number, sb.invoice_date
from public.stock_movements sm
join public.bills b on b.id = sm.source_id
join public.medications med on med.id = sm.medication_id
left join lateral (
  select i as item from jsonb_array_elements(case when jsonb_typeof(b.items) = 'array' then b.items else '[]'::jsonb end) i
  where i->>'medicationId' = sm.medication_id or lower(trim(i->>'description')) = lower(trim(med.name))
  limit 1
) it on true
left join public.stock_batches sb on sb.id = sm.batch_id
where sm.source_type = 'bill' and sm.reason = 'dispensed';

-- Test requests: who asked comes from the session; names come from the staff table; taking
-- a request without a technician assigns it to whoever takes it.
create or replace function public.stamp_test_request() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if auth.role() is distinct from 'service_role' or new.requested_by_staff_id is null then
      new.requested_by_staff_id := coalesce(public.current_staff_id(), new.requested_by_staff_id);
    end if;
    new.requested_by_staff_name := (select name from public.staff where id = new.requested_by_staff_id);
    new.created_at := now();
  else
    -- Taking a request and recording its result is the lab's work.
    if new.status in ('In progress', 'Done') and new.status is distinct from old.status
       and auth.role() is distinct from 'service_role' and not public.can_process_lab() then
      raise exception 'Only a lab technician can take a test request or record its result.';
    end if;
    new.requested_by_staff_id := old.requested_by_staff_id;
    new.requested_by_staff_name := old.requested_by_staff_name;
    new.created_at := old.created_at;
  end if;
  if new.status = 'In progress' and new.assigned_to_staff_id is null then
    new.assigned_to_staff_id := public.current_staff_id();
  end if;
  new.assigned_to_staff_name := (select name from public.staff where id = new.assigned_to_staff_id);
  new.completed_at := case when new.status = 'Done' then coalesce(new.completed_at, now()) end;
  new.updated_at := now();
  return new;
end
$$;
drop trigger if exists test_requests_stamp on public.test_requests;
create trigger test_requests_stamp before insert or update on public.test_requests
  for each row execute function public.stamp_test_request();

-- Pharmacy orders: who asked comes from the session; dispensing (which bills the medicines)
-- is the pharmacy's work and is stamped with who did it. A dispensed or cancelled order
-- doesn't change again (except losing its bill if that bill is deleted).
create or replace function public.stamp_pharmacy_order() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  trusted boolean := auth.role() is not distinct from 'service_role';
begin
  if tg_op = 'INSERT' then
    if new.walk_in and not trusted and not public.can_process_pharmacy() then
      raise exception 'Walk-in sales are made by the pharmacy.';
    end if;
    if not trusted or new.requested_by_staff_id is null then
      new.requested_by_staff_id := coalesce(public.current_staff_id(), new.requested_by_staff_id);
    end if;
    new.requested_by_staff_name := (select name from public.staff where id = new.requested_by_staff_id);
    if not trusted then
      new.status := 'Requested';
      new.bill_id := null;
    end if;
    new.created_at := now();
  else
    new.requested_by_staff_id := old.requested_by_staff_id;
    new.requested_by_staff_name := old.requested_by_staff_name;
    new.created_at := old.created_at;
    if not trusted then
      if old.status <> 'Requested' and (new.status is distinct from old.status or new.items is distinct from old.items
                                        or new.bill_id is not null and new.bill_id is distinct from old.bill_id) then
        raise exception 'This pharmacy order has already been %.', lower(old.status);
      end if;
      if new.status = 'Dispensed' and old.status = 'Requested' and not public.can_process_pharmacy() then
        raise exception 'Only a pharmacist can dispense medicines.';
      end if;
    end if;
    if new.status = 'Dispensed' and old.status <> 'Dispensed' then
      new.dispensed_by_staff_id := coalesce(public.current_staff_id(), new.dispensed_by_staff_id);
      new.dispensed_at := now();
    end if;
  end if;
  new.dispensed_by_staff_name := (select name from public.staff where id = new.dispensed_by_staff_id);
  new.updated_at := now();
  return new;
end
$$;
drop trigger if exists pharmacy_orders_stamp on public.pharmacy_orders;
create trigger pharmacy_orders_stamp before insert or update on public.pharmacy_orders
  for each row execute function public.stamp_pharmacy_order();

-- With Pharmacy Orders on, pharmacy bills are made by the pharmacy (dispensing an order, or a
-- counter sale on the Billing page).
create or replace function public.guard_pharmacy_bill() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.bill_type = 'Pharmacy' and (tg_op = 'INSERT' or old.bill_type is distinct from 'Pharmacy')
     and auth.role() is distinct from 'service_role' and not public.can_process_pharmacy() then
    raise exception 'Pharmacy bills are made by the pharmacy. Send the medicines to the pharmacy from the patient page.';
  end if;
  return new;
end
$$;
-- The next billing code for a kind of bill: PHA-00001, LAB-00001, RAD-00001, TRT-00001, ...
create or replace function public.next_billing_code(category text) returns text
language plpgsql security definer set search_path = public as $$
declare
  prefix text;
  n bigint;
begin
  if category = 'Pharmacy' then prefix := 'PHA'; n := nextval('public.billing_code_pha_seq');
  elsif category = 'Lab' then prefix := 'LAB'; n := nextval('public.billing_code_lab_seq');
  elsif category = 'Radiology' then prefix := 'RAD'; n := nextval('public.billing_code_rad_seq');
  elsif category = 'Room' then prefix := 'BED'; n := nextval('public.billing_code_bed_seq');
  elsif category = 'Visit' then prefix := 'VIS'; n := nextval('public.billing_code_vis_seq');
  else prefix := 'TRT'; n := nextval('public.billing_code_trt_seq');
  end if;
  return prefix || '-' || case when n < 100000 then lpad(n::text, 5, '0') else n::text end;
end
$$;

-- A bill's kind follows its type (pharmacy bills are Pharmacy; others are Treatment, Lab,
-- Radiology or Room: bed and ICU charges), and its code is given once, by the database, when the bill is created.
create or replace function public.stamp_billing_code() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.bill_type = 'Pharmacy' then
    new.bill_category := 'Pharmacy';
  elsif new.bill_category is null or new.bill_category not in ('Lab', 'Radiology', 'Room', 'Visit', 'Treatment') then
    new.bill_category := 'Treatment';
  end if;
  if tg_op = 'INSERT' then
    new.billing_code := public.next_billing_code(new.bill_category);
  elsif old.billing_code is not null then
    new.billing_code := old.billing_code;
  else
    new.billing_code := public.next_billing_code(new.bill_category);
  end if;
  return new;
end
$$;
drop trigger if exists bills_stamp_code on public.bills;
create trigger bills_stamp_code before insert or update on public.bills
  for each row execute function public.stamp_billing_code();
create unique index if not exists bills_billing_code_idx on public.bills (billing_code);

-- Bills made before billing codes existed get theirs, oldest first.
do $$
declare r record;
begin
  for r in select id from public.bills where billing_code is null order by created_at, id loop
    update public.bills set bill_category = bill_category where id = r.id;
  end loop;
end
$$;

drop trigger if exists bills_guard_pharmacy on public.bills;
create trigger bills_guard_pharmacy before insert or update of bill_type on public.bills
  for each row execute function public.guard_pharmacy_bill();

-- Taking payment (marking a bill paid, partly paid or cancelled, or changing how or when it was
-- paid) is the billing department's job, or the pharmacy's for pharmacy bills while Pharmacy
-- Orders is on. Online payments are recorded by the server (service role).
create or replace function public.guard_bill_payment() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  pharmacy boolean := new.bill_type = 'Pharmacy' and public.pharmacy_orders_on();
begin
  -- A discount over the limits has to be approved by the Super Admin before the bill is paid.
  if new.discount_status = 'Pending' and new.payment_status in ('Paid', 'Partially Paid') then
    raise exception 'This bill''s discount is waiting for the Super Admin''s approval. It can be paid once it is approved.';
  end if;
  if auth.role() is distinct from 'service_role'
     and ((tg_op = 'INSERT' and new.payment_status <> 'Unpaid')
          or (tg_op = 'UPDATE' and (new.payment_status is distinct from old.payment_status
                                    or new.payment_method is distinct from old.payment_method
                                    or new.payment_date is distinct from old.payment_date)))
     and coalesce(current_setting('seva.insurance_sync', true), '') <> 'on'
     -- the bill of a quick visit follows the fee recorded on the visit, which the people at the desk or camp record
     and coalesce(current_setting('seva.quick_visit_sync', true), '') <> 'on'
     -- a new insured bill that is only 'Partially Paid' because its claim is already settled took nothing from the patient
     and not (tg_op = 'INSERT' and new.insurer_amount > 0 and not new.patient_share_paid)
     and not public.responsible(case when pharmacy then 'collectPharmacy' else 'collectPayments' end) then
    raise exception '%', case when pharmacy then 'Payments for pharmacy bills are taken by the pharmacy.'
                              else 'Payments are taken by the billing department.' end;
  end if;
  return new;
end
$$;
drop trigger if exists bills_guard_payment on public.bills;
create trigger bills_guard_payment before insert or update on public.bills
  for each row execute function public.guard_bill_payment();

-- Discount approval. A discount over the limits (an amount, or a % of the bill) is Pending until
-- the Super Admin approves it; the Super Admin's own discounts are approved at once. The status
-- and decision can only be changed here and by decide_discount(), never directly. If a bill's
-- discount grows after it was approved, it needs approving again.
create or replace function public.apply_discount_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  limit_amount numeric;
  limit_percent numeric;
  gross numeric;
  over boolean;
  super boolean := auth.role() = 'service_role' or public.has_role(array['Super Admin']);
begin
  if current_setting('seva.deciding', true) = 'on' then
    return new;  -- decide_discount() is setting the outcome
  end if;
  select discount_limit_amount, discount_limit_percent into limit_amount, limit_percent
  from public.hospital_profile where id = 1;
  limit_amount := coalesce(limit_amount, 10000);
  limit_percent := coalesce(limit_percent, 20);
  new.discount_amount := coalesce(new.discount_amount, 0);
  gross := coalesce(new.total_amount, 0) + new.discount_amount;
  over := new.discount_amount > 0
          and (new.discount_amount > limit_amount or (gross > 0 and new.discount_amount * 100 > limit_percent * gross));

  if tg_op = 'UPDATE' then  -- the decision fields are not for clients to change
    new.discount_decided_by := old.discount_decided_by;
    new.discount_decided_at := old.discount_decided_at;
    new.discount_decision_note := old.discount_decision_note;
  end if;

  if not over then
    new.discount_status := 'None';
  elsif super then
    new.discount_status := 'Approved';
    if tg_op = 'INSERT' or old.discount_status is distinct from 'Approved' or new.discount_amount is distinct from old.discount_amount then
      new.discount_decided_by := public.current_staff_id();
      new.discount_decided_at := now();
      new.discount_decision_note := null;
    end if;
  elsif tg_op = 'UPDATE' and old.discount_status = 'Approved' and new.discount_amount <= old.discount_amount then
    new.discount_status := 'Approved';  -- already approved, and not increased
  else
    new.discount_status := 'Pending';
    new.discount_decided_by := null;
    new.discount_decided_at := null;
    new.discount_decision_note := null;
  end if;
  return new;
end
$$;
drop trigger if exists bills_discount_rules on public.bills;
create trigger bills_discount_rules before insert or update on public.bills
  for each row execute function public.apply_discount_rules();

-- The Super Admin approves a discount, or rejects it: the bill then goes back to its full price
-- (each line without its share of the discount).
create or replace function public.decide_discount(bill text, approve boolean, note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  b public.bills;
begin
  if not public.has_role(array['Super Admin']) then
    raise exception 'Only the Super Admin can approve or reject a discount.';
  end if;
  select * into b from public.bills where id = bill for update;
  if not found then
    raise exception 'Bill not found.';
  end if;
  if b.discount_status <> 'Pending' then
    raise exception 'This discount is not waiting for approval.';
  end if;
  perform set_config('seva.deciding', 'on', true);
  if approve then
    update public.bills
       set discount_status = 'Approved', discount_decided_by = public.current_staff_id(), discount_decided_at = now(),
           discount_decision_note = nullif(trim(coalesce(note, '')), '')
     where id = bill;
  else
    update public.bills
       set items = (select coalesce(jsonb_agg((item - 'discountAmount')
                      || jsonb_build_object('total', round(coalesce((item ->> 'quantity')::numeric, 0) * coalesce((item ->> 'unitPrice')::numeric, 0), 2))
                    order by position), '[]'::jsonb)
                    from jsonb_array_elements(b.items) with ordinality as lines(item, position)),
           total_amount = b.total_amount + b.discount_amount,
           discount_amount = 0, discount_percent = null,
           discount_status = 'Rejected', discount_decided_by = public.current_staff_id(), discount_decided_at = now(),
           discount_decision_note = nullif(trim(coalesce(note, '')), '')
     where id = bill;
  end if;
  insert into public.audit_log (entity_type, entity_id, action_type, change_details)
  values ('bill', bill, case when approve then 'Discount Approved' else 'Discount Rejected' end,
          'Discount of ₹' || b.discount_amount || ' ' || case when approve then 'approved' else 'rejected' end
          || coalesce(': ' || nullif(trim(coalesce(note, '')), ''), '') || '.');
end
$$;

-- Notifications for bills: a new bill (to whoever takes the payment), a discount that needs
-- approval (to the Super Admins) and its outcome (to whoever made the bill). Bills dated more
-- than a day back (sample data, imports) do not notify.
create or replace function public.notify_bill_events() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  code text := coalesce(new.billing_code, new.id);
  link text := '/billing/form?billId=' || new.id;
begin
  -- (a quick visit's bill is taken at the same desk, so it does not send a notification each time)
  if tg_op = 'INSERT' and new.quick_visit_id is null and new.created_at > now() - interval '1 day' then
    perform public.notify(
      case when new.bill_category = 'Pharmacy' and public.pharmacy_orders_on()
           then public.staff_for_duty('collectPharmacy') else public.staff_for_duty('collectPayments') end,
      'bill', 'New bill ' || code,
      new.patient_name || ' · ₹' || trim(to_char(new.total_amount, 'FM999999990.00')) || ' · ' || coalesce(nullif(new.payment_status, ''), 'Unpaid'),
      link);
  end if;
  if new.discount_status = 'Pending' and (tg_op = 'INSERT' or old.discount_status is distinct from 'Pending'
                                          or old.discount_amount is distinct from new.discount_amount) then
    perform public.notify(public.super_admins(), 'discount_approval', 'Discount needs your approval · ' || code,
      new.patient_name || ' · discount ₹' || trim(to_char(new.discount_amount, 'FM999999990.00'))
        || case when new.discount_percent is not null then ' (' || new.discount_percent || '%)' else '' end
        || ' on ₹' || trim(to_char(new.total_amount + new.discount_amount, 'FM999999990.00')),
      '/approvals');
  end if;
  if tg_op = 'UPDATE' and old.discount_status = 'Pending' and new.discount_status in ('Approved', 'Rejected') then
    perform public.notify(array[new.processed_by_staff_id], 'discount_decision',
      'Discount ' || lower(new.discount_status) || ' · ' || code,
      new.patient_name || coalesce(' · ' || new.discount_decision_note, '')
        || case when new.discount_status = 'Approved' then ' · the bill can now be paid' else ' · the bill is back at its full price' end,
      link);
  end if;
  return null;
exception when others then
  return null;
end
$$;
drop trigger if exists bills_notify on public.bills;
create trigger bills_notify after insert or update on public.bills
  for each row execute function public.notify_bill_events();

-- A payment made by the hospital (to the accounts team and the Super Admin, and to the staff
-- member paid, for a salary or a doctor's fee).
create or replace function public.notify_payment_events() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  amount text := trim(to_char(coalesce(new.amount, 0), 'FM999999990.00'));
  payee bigint;
begin
  if new.created_at < now() - interval '1 day' then
    return null;
  end if;
  perform public.notify(
    public.staff_with_roles(array(select r from unnest(public.roles_for_page('payments')) r where r in ('Admin', 'Accounts')) || array['Super Admin']),
    'payment', 'New payment ' || new.id,
    coalesce(nullif(new.payment_type, ''), 'Payment') || ' · ₹' || amount || coalesce(' · ' || nullif(new.payee_name, ''), ''),
    '/payments/form?paymentId=' || new.id);
  if new.payee_type = 'StaffMember' and new.payee_id ~ '^[0-9]+$' then
    payee := new.payee_id::bigint;
    perform public.notify(array[payee], 'payment',
      case when new.payment_type = 'Salary' then 'Your salary payment' when new.payment_type = 'Doctor Fee' then 'Your doctor fee payment' else 'A payment for you' end,
      '₹' || amount || ' · ' || coalesce(nullif(new.payment_method, ''), 'recorded') || ' · ' || new.id, null);
  end if;
  return null;
exception when others then
  return null;
end
$$;
drop trigger if exists payments_notify on public.payments;
create trigger payments_notify after insert on public.payments
  for each row execute function public.notify_payment_events();

-- The day a patient was admitted, from how it is stored (an ISO date and time, or dd/MM/yyyy).
create or replace function public.admission_day(value text) returns date
language sql immutable as $$
  select case when value ~ '^\d{4}-\d{2}-\d{2}' then left(value, 10)::date else public.parse_dmy(value) end
$$;

-- A patient admitted (to the care team and the department), and staff newly assigned to a
-- patient. Admissions dated more than two days back (sample data) do not notify.
create or replace function public.notify_patient_events() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  name text := new.first_name || ' ' || new.last_name;
  link text := '/patients/' || lpad(new.id::text, 3, '0');
  team bigint[] := array_remove(array[new.attending_doctor_id, new.attending_nurse_id], null) || coalesce(new.assigned_staff_ids, '{}');
  admitted boolean;
  fresh bigint[];
  day date;
begin
  day := public.admission_day(new.admission_date);
  admitted := new.admission_date is not null and (day is null or day >= current_date - 2)
              and (tg_op = 'INSERT' or old.admission_date is null);
  if admitted then
    team := team || coalesce((select array_agg(staff_id) from public.department_staff where department_id = new.department_id), '{}');
    perform public.notify(team, 'admission', 'Patient admitted: ' || name,
      coalesce(nullif(new.reason_for_visit, ''), 'New admission') || ' · ' || coalesce(new.condition, 'Unassigned'), link);
  end if;
  if tg_op = 'UPDATE' then
    fresh := array(select unnest(coalesce(new.assigned_staff_ids, '{}')) except select unnest(coalesce(old.assigned_staff_ids, '{}')));
    if new.attending_doctor_id is distinct from old.attending_doctor_id and new.attending_doctor_id is not null then
      fresh := fresh || new.attending_doctor_id;
    end if;
    if new.attending_nurse_id is distinct from old.attending_nurse_id and new.attending_nurse_id is not null then
      fresh := fresh || new.attending_nurse_id;
    end if;
    if admitted then
      fresh := array(select unnest(fresh) except select unnest(team));  -- already told above
    end if;
    if cardinality(fresh) > 0 then
      perform public.notify(fresh, 'assignment', 'You were assigned to ' || name,
        coalesce(nullif(new.reason_for_visit, ''), 'Patient') || ' · ' || coalesce(new.condition, 'Unassigned'), link);
    end if;
  end if;
  return null;
exception when others then
  return null;
end
$$;
drop trigger if exists patients_notify on public.patients;
create trigger patients_notify after insert or update on public.patients
  for each row execute function public.notify_patient_events();

-- A new lab request (to the technician it was sent to, or to every lab technician) and its
-- result (to whoever asked).
create or replace function public.notify_lab_events() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  name text := (select first_name || ' ' || last_name from public.patients where id = new.patient_id);
  link text := '/patients/' || lpad(new.patient_id::text, 3, '0');
begin
  if tg_op = 'INSERT' then
    perform public.notify(
      case when new.assigned_to_staff_id is not null then array[new.assigned_to_staff_id] else public.staff_for_duty('performTests') end,
      'lab_request', 'New lab request: ' || new.test_type_name || case when new.priority = 'Urgent' then ' (urgent)' else '' end,
      name || coalesce(' · ' || nullif(new.notes, ''), ''), '/lab');
  elsif old.status is distinct from 'Done' and new.status = 'Done' then
    perform public.notify(array[new.requested_by_staff_id], 'result_ready', 'Result ready: ' || new.test_type_name, name, link || '?tab=tests');
  end if;
  return null;
exception when others then
  return null;
end
$$;
drop trigger if exists test_requests_notify on public.test_requests;
create trigger test_requests_notify after insert or update on public.test_requests
  for each row execute function public.notify_lab_events();

-- A new pharmacy order (to the pharmacists) and its dispensing (to whoever sent it).
create or replace function public.notify_pharmacy_events() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  name text := (select first_name || ' ' || last_name from public.patients where id = new.patient_id);
  medicines text := (select string_agg(item ->> 'medicationName', ', ') from jsonb_array_elements(new.items) item);
  link text := '/patients/' || lpad(new.patient_id::text, 3, '0');
begin
  if tg_op = 'INSERT' then
    perform public.notify(public.staff_for_duty('dispense'), 'pharmacy_order', 'New pharmacy order', name || ' · ' || coalesce(medicines, ''), '/pharmacy-orders');
  elsif old.status is distinct from 'Dispensed' and new.status = 'Dispensed' then
    perform public.notify(array[new.requested_by_staff_id], 'dispensed', 'Medicines dispensed', name || ' · ' || coalesce(medicines, ''), link || '?tab=medicines');
  end if;
  return null;
exception when others then
  return null;
end
$$;
drop trigger if exists pharmacy_orders_notify on public.pharmacy_orders;
create trigger pharmacy_orders_notify after insert or update on public.pharmacy_orders
  for each row execute function public.notify_pharmacy_events();

-- -----------------------------------------------------------------------------
-- Functions the app calls
-- -----------------------------------------------------------------------------

create or replace function public.clock_in(note text default null) returns public.staff_attendance
language plpgsql security definer set search_path = public as $$
declare
  me bigint := public.current_staff_id();
  entry public.staff_attendance;
begin
  if me is null then
    raise exception 'Only active staff can clock in.';
  end if;
  if exists (select 1 from public.staff_attendance where staff_id = me and clock_out is null) then
    raise exception 'You are already clocked in.';
  end if;
  perform set_config('seva.clock', 'on', true);
  insert into public.staff_attendance (staff_id, clock_in, notes)
  values (me, now(), nullif(trim(note), ''))
  returning * into entry;
  perform set_config('seva.clock', '', true);
  return entry;
end
$$;

create or replace function public.clock_out(note text default null) returns public.staff_attendance
language plpgsql security definer set search_path = public as $$
declare
  me bigint := public.current_staff_id();
  entry public.staff_attendance;
begin
  if me is null then
    raise exception 'Only active staff can clock out.';
  end if;
  perform set_config('seva.clock', 'on', true);
  update public.staff_attendance
     set clock_out = greatest(now(), clock_in + interval '1 second'),
         notes = coalesce(nullif(trim(note), ''), notes)
   where staff_id = me and clock_out is null
  returning * into entry;
  perform set_config('seva.clock', '', true);
  if entry.id is null then
    raise exception 'You are not clocked in.';
  end if;
  return entry;
end
$$;

-- Insurance structure (patients, claims, bill split) lives here because the money summaries below read it;
-- the triggers and policies that go with it are in the Insurance section near the end of this file.
alter table public.patients
  add column if not exists insurance_scheme      text not null default 'None',
  add column if not exists insurer_name          text default '',
  add column if not exists insurance_number      text default '',   -- policy, card or Aarogyasri health card number
  add column if not exists insurance_member_name text default '',   -- policy or card holder, if not the patient
  add column if not exists insurance_valid_till  date,
  add column if not exists insurance_notes       text default '',
  add column if not exists insurance_documents   text[] not null default '{}';
alter table public.patients drop constraint if exists patients_insurance_scheme_check;
alter table public.patients add constraint patients_insurance_scheme_check
  check (insurance_scheme in ('None', 'Aarogyasri', 'Private insurance', 'CGHS', 'ESI', 'Other government scheme'));

create sequence if not exists public.insurance_claims_seq;
create table if not exists public.insurance_claims (
  id                    text primary key default 'claim_' || nextval('public.insurance_claims_seq'),
  patient_id            bigint not null references public.patients (id) on delete restrict,
  scheme                text not null default 'Private insurance',
  insurer_name          text default '',
  claim_number          text default '',
  status                text not null default 'Preparing',
  submitted_on          date,
  approved_amount       numeric(12, 2),
  received_amount       numeric(12, 2) not null default 0,
  received_on           date,
  payment_reference     text default '',
  notes                 text default '',                 -- queries from the insurer, reasons for rejection
  documents             text[] not null default '{}',    -- claim papers, approval letters, discharge summary
  created_by_staff_id   bigint references public.staff (id) on delete set null,
  created_by_staff_name text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint insurance_claims_status_check check (status in ('Preparing', 'Submitted', 'Query', 'Approved', 'Settled', 'Rejected')),
  constraint insurance_claims_received_check check (received_amount >= 0)
);
create index if not exists insurance_claims_patient_idx on public.insurance_claims (patient_id);
create index if not exists insurance_claims_status_idx on public.insurance_claims (status);

alter table public.bills
  add column if not exists insurer_amount      numeric(12, 2) not null default 0,
  add column if not exists insurance_claim_id  text references public.insurance_claims (id) on delete set null,
  add column if not exists patient_share_paid  boolean not null default false,
  add column if not exists insurer_received    boolean not null default false;
alter table public.bills drop constraint if exists bills_insurer_amount_check;
alter table public.bills add constraint bills_insurer_amount_check check (insurer_amount >= 0);
create index if not exists bills_insurance_claim_idx on public.bills (insurance_claim_id) where insurance_claim_id is not null;

-- What has actually been collected on a bill: all of it when Paid; for an insured bill that is
-- partly paid, whichever of the two shares is in; otherwise half (partial amounts are not kept).
do $$ begin
  alter table public.bills add column collected_amount numeric(12, 2) generated always as (
    case payment_status
      when 'Paid' then total_amount
      when 'Partially Paid' then
        case when insurer_amount > 0
             then (case when patient_share_paid then total_amount - insurer_amount else 0 end)
                  + (case when insurer_received then insurer_amount else 0 end)
             else round(total_amount / 2, 2) end
      else 0 end) stored;
exception when duplicate_column then null; end $$;

-- Financial Dashboard totals for a period (bills by billed_on, payments by paid_on; null
-- dates = all time). The monthly series covers the period's months (at most 24), or the
-- last 6 months for all time. Doctor and referral fee tables are what is owed now.
-- SECURITY INVOKER: row level security still applies to the caller.
create or replace function public.financial_summary(tz text default 'Asia/Kolkata', from_date date default null, to_date date default null)
returns jsonb
language sql stable security invoker set search_path = public as $$
  with
  b as (select * from public.bills
        where (from_date is null or billed_on >= from_date) and (to_date is null or billed_on <= to_date)),
  p as (select * from public.payments
        where (from_date is null or paid_on >= from_date) and (to_date is null or paid_on <= to_date)),
  bounds as (
    select
      case when from_date is null and to_date is null
           then date_trunc('month', now() at time zone tz) - interval '5 months'
           else greatest(date_trunc('month', coalesce(from_date, (select min(billed_on) from public.bills), (now() at time zone tz)::date)),
                         date_trunc('month', coalesce(to_date, (now() at time zone tz)::date)) - interval '23 months')
      end as first_month,
      date_trunc('month', coalesce(to_date, (now() at time zone tz)::date)) as last_month
  ),
  months as (
    select generate_series(first_month, greatest(first_month, last_month), interval '1 month') as month from bounds
  ),
  bill_months as (
    select date_trunc('month', billed_on) as month,
           sum(total_amount) as billed,
           sum(collected_amount) as collected
    from b group by 1
  ),
  payment_months as (
    select date_trunc('month', paid_on) as month, sum(amount) as spent from p group by 1
  ),
  doctor_fees as (
    select pt.attending_doctor_id as "doctorId",
           coalesce(s.name, 'Staff #' || pt.attending_doctor_id) as doctor,
           coalesce(array_agg(distinct d.name) filter (where d.name is not null), '{}') as departments,
           count(*) as cases,
           coalesce(sum(pt.doctor_fee) filter (where pt.doctor_fee_status = 'Paid'), 0) as paid,
           coalesce(sum(pt.doctor_fee) filter (where pt.doctor_fee_status is distinct from 'Paid'), 0) as pending
    from public.patients pt
    left join public.staff s on s.id = pt.attending_doctor_id
    left join public.departments d on d.id = pt.department_id
    where pt.attending_doctor_id is not null and pt.doctor_fee is not null
    group by pt.attending_doctor_id, s.name
  ),
  -- Unpaid referrals without their own fee count at the doctor's default fixed fee.
  referral_fees as (
    select pt.referred_doctor_id as "doctorId",
           coalesce(r.name, 'Referring doctor #' || pt.referred_doctor_id) as doctor,
           count(*) as referrals,
           coalesce(sum(pt.referral_fee) filter (where pt.referral_fee_status = 'Paid'), 0) as paid,
           coalesce(sum(coalesce(pt.referral_fee, r.default_referral_fee))
             filter (where pt.referral_fee_status is distinct from 'Paid'), 0) as pending,
           count(*) filter (where pt.referral_fee_status is distinct from 'Paid'
                              and coalesce(pt.referral_fee, r.default_referral_fee) is null) as unpriced
    from public.patients pt
    left join public.referring_doctors r on r.id = pt.referred_doctor_id
    where pt.referred_doctor_id is not null
    group by pt.referred_doctor_id, r.name
  )
  select jsonb_build_object(
    'billCount', (select count(*) from b),
    'paymentCount', (select count(*) from p),
    'totalBilled', (select coalesce(sum(total_amount), 0) from b),
    -- What was collected: Paid bills in full; Partially Paid ones by the shares that are in (half when
    -- the bill has no insurer share, as partial amounts aren't recorded).
    'totalCollected', (select round(coalesce(sum(collected_amount), 0), 2) from b),
    'totalSpent', (select coalesce(sum(amount), 0) from p),
    'billStatusCounts', (select coalesce(jsonb_object_agg(status, n), '{}') from
                           (select coalesce(nullif(payment_status, ''), 'Unknown') as status, count(*) as n from b group by 1) x),
    'billTypeAmounts', (select coalesce(jsonb_object_agg(type, total), '{}') from
                          (select coalesce(nullif(bill_type, ''), 'Unknown') as type, sum(total_amount) as total from b group by 1) x),
    'paymentTypeAmounts', (select coalesce(jsonb_object_agg(type, total), '{}') from
                             (select coalesce(nullif(payment_type, ''), 'Unknown') as type, sum(amount) as total from p group by 1) x),
    'receivedByMethod', (select coalesce(jsonb_object_agg(method, total), '{}') from
                           (select method, round(sum(amount), 2) as total from (
                              select coalesce(nullif(payment_method, ''), 'Not recorded') as method,
                                     collected_amount - case when insurer_received then insurer_amount else 0 end as amount
                              from b where payment_status in ('Paid', 'Partially Paid')
                              union all
                              select 'Insurance', insurer_amount from b
                              where insurer_received and insurer_amount > 0 and payment_status in ('Paid', 'Partially Paid')
                            ) y where amount <> 0 group by method) x),
    'paidOutByMethod', (select coalesce(jsonb_object_agg(method, total), '{}') from
                          (select coalesce(nullif(payment_method, ''), 'Not recorded') as method, sum(amount) as total from p group by 1) x),
    'monthly', (select jsonb_agg(jsonb_build_object(
                  'month', to_char(m.month, 'YYYY-MM'),
                  'billed', coalesce(bm.billed, 0),
                  'collected', coalesce(bm.collected, 0),
                  'spent', coalesce(pm.spent, 0)) order by m.month)
                from months m
                left join bill_months bm on bm.month = m.month
                left join payment_months pm on pm.month = m.month),
    'doctorFees', (select coalesce(jsonb_agg(to_jsonb(f) order by f.pending desc, f.doctor), '[]') from doctor_fees f),
    'referralFees', (select coalesce(jsonb_agg(to_jsonb(f) order by f.pending desc, f.doctor), '[]') from referral_fees f)
  )
$$;

-- Inventory page: every pharmacy item and material with its stock on hand (all time), its
-- average purchase cost, and what came in and went out in the period (null dates: all time).
-- Items never bought at a recorded price are valued at their list price (costFromList).
create or replace function public.inventory_summary(from_date date default null, to_date date default null)
returns jsonb
language sql stable security invoker set search_path = public as $$
  with items as (
    select 'pharmacy' as kind, id, name, coalesce(unit_of_measure, '') as unit, coalesce(treatment, '') as category,
           coalesce(cost_price, list_price) as list_price, reorder_level, max_level
    from public.medications
    union all
    select 'material', id, name, coalesce(unit_of_measure, ''), coalesce(category, ''), coalesce(cost_price, list_price), reorder_level, null::numeric
    from public.materials
  ), totals as (
    select coalesce(medication_id, material_id) as item_id,
           sum(quantity) as on_hand,
           sum(quantity * unit_cost) filter (where quantity > 0 and unit_cost is not null)
             / nullif(sum(quantity) filter (where quantity > 0 and unit_cost is not null), 0) as avg_cost,
           sum(quantity) filter (where quantity > 0 and (from_date is null or moved_on >= from_date)
                                   and (to_date is null or moved_on <= to_date)) as qty_in,
           -sum(quantity) filter (where quantity < 0 and (from_date is null or moved_on >= from_date)
                                    and (to_date is null or moved_on <= to_date)) as qty_out,
           -sum(quantity) filter (where reason = 'expired' and (from_date is null or moved_on >= from_date)
                                    and (to_date is null or moved_on <= to_date)) as qty_expired,
           -- Sold or used in the last 30 days, whatever the period: the basis for keeping
           -- two weeks of stock (src/lib/inventory.ts).
           -sum(quantity) filter (where reason in ('dispensed', 'used') and moved_on > current_date - 30) as used_30_days,
           max(moved_on) as last_moved
    from public.stock_movements
    group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'kind', i.kind, 'id', i.id, 'name', i.name, 'unit', i.unit, 'category', i.category,
           'reorderLevel', i.reorder_level, 'maxLevel', i.max_level,
           'onHand', coalesce(t.on_hand, 0),
           'unitCost', round(coalesce(t.avg_cost, i.list_price, 0), 2),
           'costFromList', t.avg_cost is null,
           'qtyIn', coalesce(t.qty_in, 0),
           'qtyOut', coalesce(t.qty_out, 0),
           'qtyExpired', coalesce(t.qty_expired, 0),
           'used30Days', coalesce(t.used_30_days, 0),
           'lastMoved', t.last_moved
         ) order by i.kind, lower(i.name)), '[]'::jsonb)
  from items i
  left join totals t on t.item_id = i.id
$$;

-- Home dashboard: a short summary for the signed-in person, containing only what their
-- role may see (the role lists match PAGE_ROLES in src/config/permissions.ts). One call,
-- about 1 KB. Sections a role may not see are left out, not zeroed.
create or replace function public.home_summary(tz text default 'Asia/Kolkata')
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me bigint := public.current_staff_id();
  today date := (now() at time zone tz)::date;
  now_time time := (now() at time zone tz)::time;
  result jsonb;
begin
  if me is null then
    return null;
  end if;

  -- Everyone: patients in care, and their own patients and duty.
  select jsonb_build_object('patients', jsonb_build_object(
           'inCare', count(*) filter (where condition <> 'Discharged'),
           'critical', count(*) filter (where condition = 'Critical'),
           'newToday', count(*) filter (where coalesce(
                         case when admission_date ~ '^\d{4}-\d{2}-\d{2}T' then (admission_date::timestamptz at time zone tz)::date end,
                         public.parse_dmy(admission_date), (created_at at time zone tz)::date) = today),
           'mine', count(*) filter (where condition <> 'Discharged'
                                      and (attending_doctor_id = me or attending_nurse_id = me or me = any (assigned_staff_ids))),
           'myCritical', count(*) filter (where condition = 'Critical'
                                            and (attending_doctor_id = me or attending_nurse_id = me or me = any (assigned_staff_ids)))))
    into result
    from public.patients;

  result := result || jsonb_build_object('duty', jsonb_build_object(
    'clockedInSince', (select clock_in from public.staff_attendance where staff_id = me and clock_out is null),
    'onDutyNow', (select count(*) from public.staff_attendance where clock_out is null),
    'nextShift', (select jsonb_build_object('date', shift_date, 'type', shift_type,
                                            'start', to_char(start_time, 'HH24:MI'), 'end', to_char(end_time, 'HH24:MI'))
                  from public.staff_shifts
                  where staff_id = me
                    and (shift_date > today or (shift_date = today and (end_time > now_time or end_time <= start_time)))
                  order by shift_date, start_time
                  limit 1)));

  -- Quick visits seen today (outpatients and camps), for the roles that record them.
  if public.has_role(array['Super Admin', 'Admin', 'Doctor', 'Nurse', 'Receptionist', 'Lab Technician']) and public.module_on('quickVisits') then
    result := result || (select jsonb_build_object('visits', jsonb_build_object(
      'today', count(*), 'camp', count(*) filter (where visit_type = 'Camp'), 'outpatient', count(*) filter (where visit_type = 'Outpatient'),
      'followUps', (select count(*) from public.quick_visits where follow_up and lead_status in ('New', 'Called'))))
      from public.quick_visits where visit_date = today);
  end if;

  -- Discounts waiting for the Super Admin's approval.
  if public.has_role(array['Super Admin']) then
    result := result || jsonb_build_object('approvals', jsonb_build_object(
      'pending', (select count(*) from public.bills where discount_status = 'Pending')));
  end if;

  -- Billing (every role that opens Billing).
  if public.can_see_all_bills() and public.module_on('billing') then
    result := result || (select jsonb_build_object('billing', jsonb_build_object(
      'todayCount', count(*) filter (where billed_on = today and payment_status <> 'Cancelled'),
      'todayAmount', coalesce(sum(total_amount) filter (where billed_on = today and payment_status <> 'Cancelled'), 0),
      'unpaidCount', count(*) filter (where payment_status in ('Unpaid', 'Partially Paid')),
      'unpaidAmount', coalesce(sum(total_amount - collected_amount) filter (where payment_status in ('Unpaid', 'Partially Paid')), 0)))
      from public.bills);
  end if;

  -- Money in and out (the Financial Dashboard roles).
  if public.page_allowed('financialDashboard') and public.module_on('financialDashboard') then
    result := result || jsonb_build_object('money', jsonb_build_object(
      'collectedToday', (select coalesce(sum(total_amount), 0) from public.bills
                         where payment_status = 'Paid' and public.parse_dmy(payment_date) = today),
      'collectedMonth', (select coalesce(sum(total_amount), 0) from public.bills
                         where payment_status = 'Paid' and public.parse_dmy(payment_date) >= date_trunc('month', today)::date),
      'paidOutToday', (select coalesce(sum(amount), 0) from public.payments where paid_on = today),
      'paidOutMonth', (select coalesce(sum(amount), 0) from public.payments where paid_on >= date_trunc('month', today)::date)));
  end if;

  -- Fees the hospital owes (the roles that settle them).
  if public.has_role(array['Super Admin', 'Accounts']) and public.page_allowed('payments') and public.module_on('payments') then
    result := result || (select jsonb_build_object('feesOwed', jsonb_build_object(
      'doctorAmount', coalesce(sum(doctor_fee) filter (where doctor_fee_status = 'Pending' and attending_doctor_id is not null), 0),
      'doctorCases', count(*) filter (where doctor_fee is not null and doctor_fee_status = 'Pending' and attending_doctor_id is not null),
      'referralAmount', coalesce(sum(referral_fee) filter (where referral_fee_status = 'Pending' and referred_doctor_id is not null), 0),
      'referralCases', count(*) filter (where referred_doctor_id is not null and referral_fee_status = 'Pending')))
      from public.patients);
  end if;

  -- A doctor's own fees still to be paid.
  if public.has_role(array['Doctor']) then
    result := result || (select jsonb_build_object('myFees', jsonb_build_object(
      'pendingAmount', coalesce(sum(doctor_fee), 0), 'pendingCases', count(*)))
      from public.patients
      where attending_doctor_id = me and doctor_fee is not null and doctor_fee_status = 'Pending');
  end if;

  -- Stock needing a refill (the Inventory roles).
  if public.page_allowed('inventory') and public.module_on('inventory') then
    -- Low: at or below the refill level, or less than two weeks' stock at the last 30 days' use.
    result := result || (with movements as (
        select coalesce(medication_id, material_id) as item_id, sum(quantity) as on_hand,
               -sum(quantity) filter (where reason in ('dispensed', 'used') and moved_on > current_date - 30) as used_30_days
        from public.stock_movements group by 1
      ), items as (
        select m.id, m.reorder_level, coalesce(v.on_hand, 0) as on_hand, coalesce(v.used_30_days, 0) as used_30_days
        from (select id, reorder_level from public.medications union all select id, reorder_level from public.materials) m
        left join movements v on v.item_id = m.id
      )
      select jsonb_build_object('stock', jsonb_build_object(
        'outOfStock', count(*) filter (where on_hand <= 0 and (reorder_level is not null or exists (
                          select 1 from public.stock_movements x where x.medication_id = items.id or x.material_id = items.id))),
        'low', count(*) filter (where on_hand > 0 and ((reorder_level is not null and on_hand <= reorder_level)
                                                      or on_hand < ceil(used_30_days * 14 / 30.0)))))
      from items);
  end if;

  -- Pharmacy orders waiting to be dispensed, and dispensed today.
  if public.has_role(array['Super Admin', 'Admin', 'Doctor', 'Pharmacist']) and public.module_on('pharmacyOrders') then
    result := result || (select jsonb_build_object('pharmacy', jsonb_build_object(
      'waiting', count(*) filter (where status = 'Requested'),
      'dispensedToday', count(*) filter (where status = 'Dispensed' and (dispensed_at at time zone tz)::date = today)))
      from public.pharmacy_orders
      where status = 'Requested' or dispensed_at > now() - interval '2 days');
  end if;

  -- Lab requests: assigned to me, and waiting in the queue for a technician.
  if public.has_role(array['Super Admin', 'Admin', 'Doctor', 'Nurse', 'Lab Technician']) and public.module_on('labRequests') then
    result := result || (select jsonb_build_object('lab', jsonb_build_object(
      'mine', count(*) filter (where assigned_to_staff_id = me),
      'waiting', count(*) filter (where assigned_to_staff_id is null),
      'urgent', count(*) filter (where priority = 'Urgent' and (assigned_to_staff_id is null or assigned_to_staff_id = me))))
      from public.test_requests
      where status in ('Requested', 'In progress'));
  end if;

  return result;
end
$$;

-- Lab technicians to choose from when requesting a test: who is on duty now and how many
-- open requests each has (attendance itself is private, so this only says yes or no).
create or replace function public.lab_technicians()
returns table (id bigint, name text, on_duty boolean, open_requests bigint)
language sql stable security definer set search_path = public as $$
  select s.id, s.name,
         exists (select 1 from public.staff_attendance a where a.staff_id = s.id and a.clock_out is null),
         (select count(*) from public.test_requests r where r.assigned_to_staff_id = s.id and r.status in ('Requested', 'In progress'))
  from public.staff s
  where s.role = 'Lab Technician' and s.active and public.is_active_staff()
  order by 3 desc, 4, s.name
$$;

-- Anyone signed in can choose the language the app shows them.
create or replace function public.set_my_language(lang text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if lang not in ('en', 'te') then
    raise exception 'Unsupported language: %', lang;
  end if;
  update public.staff set preferred_language = lang where id = public.current_staff_id();
end
$$;

-- Anyone signed in can update their own name and phone number (not their email, role, hire
-- date or pay: those are managed by the people who manage staff).
create or replace function public.update_my_profile(new_name text, new_phone text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.current_staff_id() is null then
    raise exception 'Not signed in.';
  end if;
  if length(trim(coalesce(new_name, ''))) < 2 or length(trim(new_name)) > 100 then
    raise exception 'Enter your name (2 to 100 characters).';
  end if;
  if length(coalesce(new_phone, '')) > 20 or coalesce(new_phone, '') !~ '^[0-9+()\- ]*$' then
    raise exception 'Enter a valid phone number.';
  end if;
  update public.staff set name = trim(new_name), phone_number = trim(coalesce(new_phone, ''))
  where id = public.current_staff_id();
end
$$;

-- Salaries: the Super Admin and Accounts only.
create or replace function public.staff_salaries()
returns table (id bigint, salary numeric)
language sql stable security definer set search_path = public as $$
  select s.id, s.salary from public.staff s
  where public.has_role(array['Super Admin', 'Accounts'])
$$;

revoke all on function public.clock_in(text) from public;
revoke all on function public.clock_out(text) from public;
revoke all on function public.financial_summary(text, date, date) from public;
grant execute on function public.clock_in(text) to authenticated;
grant execute on function public.clock_out(text) to authenticated;
grant execute on function public.financial_summary(text, date, date) to authenticated;
revoke all on function public.inventory_summary(date, date) from public;
grant execute on function public.inventory_summary(date, date) to authenticated;
revoke all on function public.home_summary(text) from public;
grant execute on function public.home_summary(text) to authenticated;
revoke all on function public.set_my_language(text) from public;
grant execute on function public.set_my_language(text) to authenticated;
revoke all on function public.update_my_profile(text, text) from public;
grant execute on function public.update_my_profile(text, text) to authenticated;
revoke all on function public.module_on(text) from public;
grant execute on function public.module_on(text) to authenticated;
revoke all on function public.decide_discount(text, boolean, text) from public;
grant execute on function public.decide_discount(text, boolean, text) to authenticated;
revoke all on function public.page_allowed(text) from public;
grant execute on function public.page_allowed(text) to authenticated;
revoke all on function public.can_see_bills() from public;
grant execute on function public.can_see_bills() to authenticated;
revoke all on function public.can_see_all_bills() from public;
grant execute on function public.can_see_all_bills() to authenticated;
revoke all on function public.can_see_bill(text, text, bigint) from public;
grant execute on function public.can_see_bill(text, text, bigint) to authenticated;
revoke all on function public.responsible(text) from public;
grant execute on function public.responsible(text) to authenticated;
revoke all on function public.lab_technicians() from public;
grant execute on function public.lab_technicians() to authenticated;
revoke all on function public.staff_salaries() from public;
grant execute on function public.staff_salaries() to authenticated;

-- -----------------------------------------------------------------------------
-- Row level security
-- -----------------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array[
    'staff', 'referring_doctors', 'medical_test_catalog', 'medications', 'materials', 'vendors',
    'treatment_templates', 'payment_methods', 'hospital_profile', 'departments', 'department_staff',
    'patients', 'care_notes', 'patient_tests', 'bills', 'payments', 'staff_shifts', 'staff_attendance', 'audit_log',
    'payment_transactions', 'stock_movements', 'hospital_links', 'test_requests', 'pharmacy_orders', 'notifications'
  ] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end
$$;

-- Staff: everyone signed in sees the roster (names on notes, assignments), but not salaries:
-- those come from staff_salaries() for the roles that manage staff. Creating and changing
-- staff goes through /api/staff (role-checked, service key), so no write policies.
revoke select on public.staff from anon, authenticated;
grant select (id, auth_user_id, name, phone_number, email, role, hire_date, active, preferred_language, created_at)
  on public.staff to authenticated;
drop policy if exists staff_select on public.staff;
create policy staff_select on public.staff for select to authenticated
  using ((select public.is_active_staff()));

-- Clinical and reference tables: any active staff reads and writes, Super Admin deletes.
do $$
declare t text;
begin
  foreach t in array array[
    'referring_doctors', 'medical_test_catalog', 'medications', 'materials', 'vendors',
    'treatment_templates', 'patients', 'care_notes', 'patient_tests', 'test_requests', 'pharmacy_orders'
  ] loop
    execute format('drop policy if exists %1$s_select on public.%1$s', t);
    execute format('drop policy if exists %1$s_insert on public.%1$s', t);
    execute format('drop policy if exists %1$s_update on public.%1$s', t);
    execute format('drop policy if exists %1$s_delete on public.%1$s', t);
    execute format('create policy %1$s_select on public.%1$s for select to authenticated using ((select public.is_active_staff()))', t);
    execute format('create policy %1$s_insert on public.%1$s for insert to authenticated with check ((select public.is_active_staff()))', t);
    execute format('create policy %1$s_update on public.%1$s for update to authenticated using ((select public.is_active_staff())) with check ((select public.is_active_staff()))', t);
    execute format('create policy %1$s_delete on public.%1$s for delete to authenticated using ((select public.has_role(array[''Super Admin''])))', t);
  end loop;
end
$$;

-- Notifications: people read, mark read and clear their own; only the database writes them.
drop policy if exists notifications_select on public.notifications;
drop policy if exists notifications_update on public.notifications;
drop policy if exists notifications_delete on public.notifications;
create policy notifications_select on public.notifications for select to authenticated
  using (recipient_staff_id = (select public.current_staff_id()));
create policy notifications_update on public.notifications for update to authenticated
  using (recipient_staff_id = (select public.current_staff_id())) with check (recipient_staff_id = (select public.current_staff_id()));
create policy notifications_delete on public.notifications for delete to authenticated
  using (recipient_staff_id = (select public.current_staff_id()));
revoke all on public.notifications from anon, authenticated;
grant select, delete on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

-- Test results: with Lab Requests on, only the lab records them (can_process_lab()).
drop policy if exists patient_tests_insert on public.patient_tests;
create policy patient_tests_insert on public.patient_tests for insert to authenticated
  with check ((select public.is_active_staff()) and (select public.can_process_lab()));

-- Bills: whoever may see bills may delete one that is still unpaid; others only the Super Admin.
drop policy if exists bills_select on public.bills;
drop policy if exists bills_insert on public.bills;
drop policy if exists bills_update on public.bills;
drop policy if exists bills_delete on public.bills;
-- Bills and payments are visible only to the roles the hospital allows on those pages
-- (Hospital Profile → Who can see what; can_see_bills() and page_allowed()).
create policy bills_select on public.bills for select to authenticated
  using (public.can_see_bill(bill_type, bill_category, patient_id)
         or ((select public.has_role(array['Doctor', 'Nurse'])) and (select public.is_my_patient(patient_id))));
create policy bills_insert on public.bills for insert to authenticated
  with check (public.can_see_bill(bill_type, bill_category, patient_id));
create policy bills_update on public.bills for update to authenticated
  using (public.can_see_bill(bill_type, bill_category, patient_id)) with check (public.can_see_bill(bill_type, bill_category, patient_id));
create policy bills_delete on public.bills for delete to authenticated
  using ((select public.has_role(array['Super Admin'])) or (public.can_see_bill(bill_type, bill_category, patient_id) and payment_status = 'Unpaid'));

-- Payments (expenses, salaries, fees): the roles that can open the Payments screen
-- (PAGE_ROLES.payments in src/config/permissions.ts).
drop policy if exists payments_select on public.payments;
drop policy if exists payments_insert on public.payments;
drop policy if exists payments_update on public.payments;
drop policy if exists payments_delete on public.payments;
create policy payments_select on public.payments for select to authenticated
  using ((select public.page_allowed('payments')));
create policy payments_insert on public.payments for insert to authenticated
  with check ((select public.page_allowed('payments')));
create policy payments_update on public.payments for update to authenticated
  using ((select public.page_allowed('payments')))
  with check ((select public.page_allowed('payments')));
create policy payments_delete on public.payments for delete to authenticated
  using ((select public.has_role(array['Super Admin'])));

-- Departments and their teams: everyone reads (to assign patients); Super Admin and Admin manage.
drop policy if exists departments_select on public.departments;
drop policy if exists departments_write on public.departments;
drop policy if exists department_staff_select on public.department_staff;
drop policy if exists department_staff_write on public.department_staff;
create policy departments_select on public.departments for select to authenticated
  using ((select public.is_active_staff()));
create policy departments_write on public.departments for all to authenticated
  using ((select public.has_role(array['Super Admin', 'Admin'])))
  with check ((select public.has_role(array['Super Admin', 'Admin'])));
create policy department_staff_select on public.department_staff for select to authenticated
  using ((select public.is_active_staff()));
create policy department_staff_write on public.department_staff for all to authenticated
  using ((select public.has_role(array['Super Admin', 'Admin'])))
  with check ((select public.has_role(array['Super Admin', 'Admin'])));

-- Payment methods: everyone reads; only the Super Admin manages them.
drop policy if exists payment_methods_select on public.payment_methods;
drop policy if exists payment_methods_write on public.payment_methods;
create policy payment_methods_select on public.payment_methods for select to authenticated
  using ((select public.is_active_staff()));
create policy payment_methods_write on public.payment_methods for all to authenticated
  using ((select public.has_role(array['Super Admin'])))
  with check ((select public.has_role(array['Super Admin'])));

-- Links to the other hospitals: the Super Admin only.
drop policy if exists hospital_links_all on public.hospital_links;
create policy hospital_links_all on public.hospital_links for all to authenticated
  using ((select public.has_role(array['Super Admin'])))
  with check ((select public.has_role(array['Super Admin'])));

-- Hospital profile: anyone may read it (the login page shows it); only the Super Admin edits.
drop policy if exists hospital_profile_select on public.hospital_profile;
drop policy if exists hospital_profile_update on public.hospital_profile;
create policy hospital_profile_select on public.hospital_profile for select to anon, authenticated
  using (true);
create policy hospital_profile_update on public.hospital_profile for update to authenticated
  using ((select public.has_role(array['Super Admin'])))
  with check ((select public.has_role(array['Super Admin'])));
grant select on public.hospital_profile to anon, authenticated;
grant update on public.hospital_profile to authenticated;

-- Duty roster: everyone reads; Super Admin and Admin plan it.
drop policy if exists staff_shifts_select on public.staff_shifts;
drop policy if exists staff_shifts_write on public.staff_shifts;
create policy staff_shifts_select on public.staff_shifts for select to authenticated
  using ((select public.is_active_staff()));
create policy staff_shifts_write on public.staff_shifts for all to authenticated
  using ((select public.has_role(array['Super Admin', 'Admin'])))
  with check ((select public.has_role(array['Super Admin', 'Admin'])));

-- Attendance: everyone sees their own; Super Admin, Admin and Accounts (salaries) see all;
-- Super Admin and Admin correct entries. Clocking in/out goes through clock_in()/clock_out().
drop policy if exists staff_attendance_select on public.staff_attendance;
drop policy if exists staff_attendance_write on public.staff_attendance;
create policy staff_attendance_select on public.staff_attendance for select to authenticated
  using (staff_id = (select public.current_staff_id()) or (select public.has_role(array['Super Admin', 'Admin', 'Accounts'])));
create policy staff_attendance_write on public.staff_attendance for all to authenticated
  using ((select public.has_role(array['Super Admin', 'Admin'])))
  with check ((select public.has_role(array['Super Admin', 'Admin'])));

-- Audit log: append-only (no update or delete policies).
drop policy if exists audit_log_select on public.audit_log;
drop policy if exists audit_log_insert on public.audit_log;
create policy audit_log_select on public.audit_log for select to authenticated
  using ((select public.is_active_staff()));
create policy audit_log_insert on public.audit_log for insert to authenticated
  with check ((select public.is_active_staff()));

-- Online payment records: staff can see them; only the server writes them (no write policies).
drop policy if exists payment_transactions_select on public.payment_transactions;
create policy payment_transactions_select on public.payment_transactions for select to authenticated
  using ((select public.can_see_all_bills()));

-- Inventory: everyone reads stock; the roles that run the pharmacy and stores add entries
-- (PAGE_ROLES.inventory in src/config/permissions.ts). Bill and payment rows are written by
-- their triggers only. Entries are never edited; Super Admin and Admin may delete a mistaken
-- manual entry (or record a correcting one).
drop policy if exists stock_movements_select on public.stock_movements;
drop policy if exists stock_movements_insert on public.stock_movements;
drop policy if exists stock_movements_delete on public.stock_movements;
create policy stock_movements_select on public.stock_movements for select to authenticated
  using ((select public.is_active_staff()));
create policy stock_movements_insert on public.stock_movements for insert to authenticated
  with check (source_type is null
              and reason in ('received', 'opening', 'used', 'expired', 'adjustment')
              and (select public.page_allowed('inventory')));
create policy stock_movements_delete on public.stock_movements for delete to authenticated
  using (source_type is null and (select public.has_role(array['Super Admin', 'Admin'])));

-- Supplier invoices (PAGE_ROLES.vendorBills): the roles that run purchasing read and record
-- them; batches (batch number, expiry, MRP) are readable by all staff like stock itself. Only
-- Super Admin and Admin delete. A batch that has been given out cannot be removed (trigger).
alter table public.purchase_invoices enable row level security;
alter table public.stock_batches enable row level security;
drop policy if exists purchase_invoices_select on public.purchase_invoices;
drop policy if exists purchase_invoices_insert on public.purchase_invoices;
drop policy if exists purchase_invoices_update on public.purchase_invoices;
drop policy if exists purchase_invoices_delete on public.purchase_invoices;
create policy purchase_invoices_select on public.purchase_invoices for select to authenticated
  using ((select public.page_allowed('vendorBills')));
create policy purchase_invoices_insert on public.purchase_invoices for insert to authenticated
  with check ((select public.page_allowed('vendorBills')));
create policy purchase_invoices_update on public.purchase_invoices for update to authenticated
  using ((select public.page_allowed('vendorBills'))) with check ((select public.page_allowed('vendorBills')));
-- Admins can delete any invoice; whoever may record invoices can delete one that has no batches
-- (what is left behind when saving the lines fails).
create policy purchase_invoices_delete on public.purchase_invoices for delete to authenticated
  using ((select public.has_role(array['Super Admin', 'Admin']))
         or ((select public.page_allowed('vendorBills')) and not exists (select 1 from public.stock_batches sb where sb.invoice_id = purchase_invoices.id)));
drop policy if exists stock_batches_select on public.stock_batches;
drop policy if exists stock_batches_insert on public.stock_batches;
drop policy if exists stock_batches_update on public.stock_batches;
drop policy if exists stock_batches_delete on public.stock_batches;
create policy stock_batches_select on public.stock_batches for select to authenticated
  using ((select public.is_active_staff()));
create policy stock_batches_insert on public.stock_batches for insert to authenticated
  with check ((select public.page_allowed('vendorBills')));
create policy stock_batches_update on public.stock_batches for update to authenticated
  using ((select public.page_allowed('vendorBills'))) with check ((select public.page_allowed('vendorBills')));
create policy stock_batches_delete on public.stock_batches for delete to authenticated
  using ((select public.has_role(array['Super Admin', 'Admin'])));
grant select on public.stock_batch_summary, public.pharmacy_dispensed_report to authenticated;

-- -----------------------------------------------------------------------------
-- File storage
-- -----------------------------------------------------------------------------

-- Private: ID cards, patient photos and attachments (shown through short-lived signed links).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('patient-files', 'patient-files', false, 1048576, array['image/jpeg', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists patient_files_select on storage.objects;
drop policy if exists patient_files_insert on storage.objects;
drop policy if exists patient_files_delete on storage.objects;
create policy patient_files_select on storage.objects for select to authenticated
  using (bucket_id = 'patient-files' and (select public.is_active_staff()));
create policy patient_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'patient-files' and (select public.is_active_staff()));
create policy patient_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'patient-files' and (select public.has_role(array['Super Admin', 'Admin'])));

-- Public: the hospital's logo and app icons (PNG; the app converts uploads).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('branding', 'branding', true, 1048576, array['image/png'])
on conflict (id) do update set public = true, file_size_limit = 1048576, allowed_mime_types = array['image/png'];

drop policy if exists branding_insert on storage.objects;
drop policy if exists branding_update on storage.objects;
drop policy if exists branding_delete on storage.objects;
create policy branding_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'branding' and (select public.has_role(array['Super Admin'])));
create policy branding_update on storage.objects for update to authenticated
  using (bucket_id = 'branding' and (select public.has_role(array['Super Admin'])));
create policy branding_delete on storage.objects for delete to authenticated
  using (bucket_id = 'branding' and (select public.has_role(array['Super Admin'])));

-- -----------------------------------------------------------------------------
-- Starting data
-- -----------------------------------------------------------------------------

insert into public.hospital_profile (id) values (1) on conflict (id) do nothing;

insert into public.payment_methods (name, used_for, sort_order) values
  ('Cash', 'Both', 10),
  ('UPI', 'Both', 20),
  ('Online/Card', 'Bills', 30),
  ('Card', 'Payments', 35),
  ('Bank Transfer', 'Payments', 40),
  ('Cheque', 'Payments', 50),
  ('Arogyasree', 'Bills', 60),
  ('Insurance', 'Bills', 70),
  ('Other', 'Both', 90)
on conflict (name) do nothing;

-- Any other method already used on a bill or payment is kept as an option too.
insert into public.payment_methods (name, used_for, sort_order)
select method, 'Both', 95 from (
  select distinct trim(payment_method) as method from public.bills
  union
  select distinct trim(payment_method) from public.payments
) used
where method <> ''
on conflict (name) do nothing;

-- Inventory: the first time this runs, build the stock entries for the pharmacy bills and
-- purchase payments recorded before inventory existed.
do $$
begin
  if not exists (select 1 from public.stock_movements where source_type is not null) then
    perform set_config('seva.stock_resync', 'on', true);
    update public.bills set items = items where bill_type = 'Pharmacy';
    update public.payments set payment_type = payment_type where payment_type in ('Pharmacy', 'Material');
    perform set_config('seva.stock_resync', '', true);
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- Quick visits and camps: a fast check-up without full registration
-- -----------------------------------------------------------------------------
-- A quick visit is one person seen for vitals, an ECG or a few tests, in the hospital
-- (Outpatient) or at a camp outside it (Camp). Camps are mostly free and used to bring people
-- in, so a visit also records whether the person agreed to be contacted and where the lead
-- stands. "Admit later" turns a visit into a registered patient (converted_patient_id).

create sequence if not exists public.camps_seq;
create table if not exists public.camps (
  id          text primary key default 'camp_' || nextval('public.camps_seq'),
  name        text not null,
  camp_date   date not null default current_date,
  place       text default '',
  notes       text default '',
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
do $$ begin create unique index if not exists camps_name_idx on public.camps (lower(trim(name)), camp_date);
exception when unique_violation then raise notice 'camps_name_idx skipped: duplicate camps exist'; end $$;

create sequence if not exists public.quick_visits_seq;
create table if not exists public.quick_visits (
  id                    text primary key default 'qv_' || nextval('public.quick_visits_seq'),
  camp_id               text references public.camps (id) on delete set null,
  visit_type            text not null default 'Outpatient',
  visit_date            date not null default current_date,
  name                  text not null,
  age                   integer,
  gender                text default '',
  mobile_number         text default '',
  bp_systolic           integer,
  bp_diastolic          integer,
  pulse                 integer,
  temperature_f         numeric(5, 1),
  spo2                  integer,
  weight_kg             numeric(5, 1),
  height_cm             numeric(5, 1),
  blood_sugar           integer,
  sugar_type            text default '',
  ecg_result            text default 'Not done',
  ecg_notes             text default '',
  tests                 jsonb not null default '[]'::jsonb,   -- [{testId, name, price}]
  notes                 text default '',
  advice                text default '',
  follow_up             boolean not null default false,
  follow_up_note        text default '',
  lead_status           text not null default 'New',
  contact_consent       boolean not null default false,       -- OK to call about follow-up and offers
  consent_given_at      timestamptz,                          -- agreed to have the check-up recorded
  attachments           text[] not null default '{}',          -- ECG strips and reports
  fee                   numeric(12, 2) not null default 0,
  fee_paid              boolean not null default false,
  converted_patient_id  bigint references public.patients (id) on delete set null,
  created_by_staff_id   bigint references public.staff (id) on delete set null,
  created_by_staff_name text,
  created_at            timestamptz not null default now(),
  constraint quick_visits_type_check check (visit_type in ('Camp', 'Outpatient')),
  constraint quick_visits_ecg_check check (ecg_result in ('Not done', 'Normal', 'Abnormal', 'Needs review')),
  constraint quick_visits_lead_check check (lead_status in ('New', 'Called', 'Booked', 'Not interested')),
  constraint quick_visits_fee_check check (fee >= 0)
);
-- A visit can be linked to a patient record so everything about the person is in one place.
-- patient_already_registered: they were already a patient when they came (a returning person),
-- as opposed to being admitted because of the visit (what the insights count as a conversion).
alter table public.quick_visits add column if not exists patient_already_registered boolean not null default false;
create index if not exists quick_visits_patient_idx on public.quick_visits (converted_patient_id) where converted_patient_id is not null;
create index if not exists quick_visits_date_idx on public.quick_visits (visit_date desc);
create index if not exists quick_visits_camp_idx on public.quick_visits (camp_id);
-- The same person is not entered twice on the same day for the same camp (or for the hospital).
do $$ begin create unique index if not exists quick_visits_person_idx
  on public.quick_visits (visit_date, lower(trim(name)), trim(coalesce(mobile_number, '')), coalesce(camp_id, ''));
exception when unique_violation then raise notice 'quick_visits_person_idx skipped: duplicate visits exist'; end $$;

-- Who recorded a visit is set by the database, not the browser.
create or replace function public.stamp_quick_visit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.role() is distinct from 'service_role' then
    if tg_op = 'INSERT' then
      new.created_by_staff_id := public.current_staff_id();
    else
      new.created_by_staff_id := old.created_by_staff_id;
    end if;
    new.created_by_staff_name := (select name from public.staff where id = new.created_by_staff_id);
  end if;
  -- The time the person agreed to have the check-up recorded (the form will not save without it).
  if tg_op = 'INSERT' then
    new.consent_given_at := coalesce(new.consent_given_at, now());
  else
    new.consent_given_at := old.consent_given_at;
  end if;
  return new;
end
$$;
drop trigger if exists quick_visits_stamp on public.quick_visits;
create trigger quick_visits_stamp before insert or update on public.quick_visits
  for each row execute function public.stamp_quick_visit();

alter table public.camps enable row level security;
alter table public.quick_visits enable row level security;
do $$
declare t text;
begin
  foreach t in array array['camps', 'quick_visits'] loop
    execute format('drop policy if exists %1$s_select on public.%1$s', t);
    execute format('drop policy if exists %1$s_insert on public.%1$s', t);
    execute format('drop policy if exists %1$s_update on public.%1$s', t);
    execute format('drop policy if exists %1$s_delete on public.%1$s', t);
    execute format('create policy %1$s_select on public.%1$s for select to authenticated using ((select public.is_active_staff()))', t);
    execute format('create policy %1$s_insert on public.%1$s for insert to authenticated with check ((select public.is_active_staff()))', t);
    execute format('create policy %1$s_update on public.%1$s for update to authenticated using ((select public.is_active_staff())) with check ((select public.is_active_staff()))', t);
    execute format('create policy %1$s_delete on public.%1$s for delete to authenticated using ((select public.has_role(array[''Super Admin'', ''Admin''])))', t);
  end loop;
end
$$;

-- -----------------------------------------------------------------------------
-- Insurance and Aarogyasri: scheme details on the patient, claims, and bills split in two
-- -----------------------------------------------------------------------------
-- A bill can have an insurer share (insurer_amount, claimed from the insurer) and a patient
-- share (the rest). The bill is Paid only when both are in: the patient's share is paid
-- (patient_share_paid) and the claim it belongs to is Settled (insurer_received). The database
-- works out payment_status from those two facts for insured bills, so it cannot be Paid while
-- the insurer still owes money. Bills without an insurer share behave exactly as before.


create or replace function public.bills_insurance_status() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  claim_status text;
begin
  new.insurer_amount := least(greatest(coalesce(new.insurer_amount, 0), 0), coalesce(new.total_amount, 0));
  if new.insurer_amount <= 0 then
    new.patient_share_paid := false;
    new.insurer_received := false;
    return new;
  end if;
  select status into claim_status from public.insurance_claims where id = new.insurance_claim_id;
  new.insurer_received := coalesce(claim_status = 'Settled', false);
  if new.payment_status = 'Cancelled' then
    return new;
  end if;
  -- Whoever takes payment marks the bill Paid (or Unpaid again) for the patient's share.
  if tg_op = 'INSERT' or new.payment_status is distinct from old.payment_status then
    if new.payment_status = 'Paid' then new.patient_share_paid := true;
    elsif new.payment_status = 'Unpaid' then new.patient_share_paid := false;
    end if;
  end if;
  new.payment_status := case
    when new.patient_share_paid and new.insurer_received then 'Paid'
    when new.patient_share_paid or new.insurer_received then 'Partially Paid'
    else 'Unpaid' end;
  if new.payment_status = 'Paid' then
    new.payment_date := coalesce(nullif(new.payment_date, ''), to_char((now() at time zone 'Asia/Kolkata')::date, 'DD/MM/YYYY'));
  end if;
  return new;
end
$$;
-- Named to run before the other checks on bills, so they see the worked-out status.
drop trigger if exists bills_a_insurance_status on public.bills;
create trigger bills_a_insurance_status before insert or update on public.bills
  for each row execute function public.bills_insurance_status();

-- Claims: who made it, when it changed, and the bills it covers follow its status.
create or replace function public.insurance_claim_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.role() is distinct from 'service_role' then
    if tg_op = 'INSERT' then
      new.created_by_staff_id := public.current_staff_id();
      new.created_by_staff_name := (select name from public.staff where id = new.created_by_staff_id);
    else
      new.created_by_staff_id := old.created_by_staff_id;
      new.created_by_staff_name := old.created_by_staff_name;
    end if;
  end if;
  if new.status = 'Settled' then
    new.received_on := coalesce(new.received_on, (now() at time zone 'Asia/Kolkata')::date);
  end if;
  new.updated_at := now();
  return new;
end
$$;
drop trigger if exists insurance_claims_stamp on public.insurance_claims;
create trigger insurance_claims_stamp before insert or update on public.insurance_claims
  for each row execute function public.insurance_claim_stamp();

create or replace function public.insurance_claim_sync_bills() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- The bills' own trigger works out their status again; this one update is allowed to change it.
  perform set_config('seva.insurance_sync', 'on', true);
  update public.bills set insurance_claim_id = insurance_claim_id where insurance_claim_id = new.id;
  perform set_config('seva.insurance_sync', '', true);
  return new;
end
$$;
drop trigger if exists insurance_claims_sync_bills on public.insurance_claims;
create trigger insurance_claims_sync_bills after update of status on public.insurance_claims
  for each row when (old.status is distinct from new.status) execute function public.insurance_claim_sync_bills();

alter table public.insurance_claims enable row level security;
drop policy if exists insurance_claims_select on public.insurance_claims;
drop policy if exists insurance_claims_insert on public.insurance_claims;
drop policy if exists insurance_claims_update on public.insurance_claims;
drop policy if exists insurance_claims_delete on public.insurance_claims;
create policy insurance_claims_select on public.insurance_claims for select to authenticated
  using ((select public.page_allowed('insuranceClaims')));
create policy insurance_claims_insert on public.insurance_claims for insert to authenticated
  with check ((select public.page_allowed('insuranceClaims')));
create policy insurance_claims_update on public.insurance_claims for update to authenticated
  using ((select public.page_allowed('insuranceClaims'))) with check ((select public.page_allowed('insuranceClaims')));
create policy insurance_claims_delete on public.insurance_claims for delete to authenticated
  using ((select public.has_role(array['Super Admin', 'Accounts'])));

-- -----------------------------------------------------------------------------
-- Vitals to record on a quick visit, set up by the Admin: "the vitals of the hour"
-- -----------------------------------------------------------------------------
-- The fixed readings (BP, pulse, temperature, SpO2, weight, height, sugar) are columns of
-- quick_visits. Anything else a camp or clinic wants to record (respiratory rate, peak flow,
-- waist, a rapid test result ...) is a vital type; its readings are kept on the visit as
-- custom_vitals, with the name and unit as they were that day, so renaming a vital later does
-- not change old visits.
create sequence if not exists public.vital_types_seq;
create table if not exists public.vital_types (
  id          text primary key default 'vt_' || nextval('public.vital_types_seq'),
  name        text not null,
  unit        text not null default '',
  normal_low  numeric,
  normal_high numeric,
  active      boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  constraint vital_types_name_check check (length(trim(name)) > 0),
  constraint vital_types_range_check check (normal_low is null or normal_high is null or normal_low <= normal_high)
);
do $$ begin
  create unique index if not exists vital_types_name_idx on public.vital_types (lower(trim(name)));
exception when unique_violation then
  raise notice 'vital_types_name_idx skipped: duplicate vital names exist; remove them and run again.';
end $$;

alter table public.quick_visits add column if not exists custom_vitals jsonb not null default '[]';
alter table public.quick_visits drop constraint if exists quick_visits_custom_vitals_check;
alter table public.quick_visits add constraint quick_visits_custom_vitals_check check (jsonb_typeof(custom_vitals) = 'array');

alter table public.vital_types enable row level security;
drop policy if exists vital_types_select on public.vital_types;
drop policy if exists vital_types_insert on public.vital_types;
drop policy if exists vital_types_update on public.vital_types;
drop policy if exists vital_types_delete on public.vital_types;
create policy vital_types_select on public.vital_types for select to authenticated
  using ((select public.is_active_staff()));
create policy vital_types_insert on public.vital_types for insert to authenticated
  with check ((select public.has_role(array['Super Admin', 'Admin'])));
create policy vital_types_update on public.vital_types for update to authenticated
  using ((select public.has_role(array['Super Admin', 'Admin']))) with check ((select public.has_role(array['Super Admin', 'Admin'])));
create policy vital_types_delete on public.vital_types for delete to authenticated
  using ((select public.has_role(array['Super Admin', 'Admin'])));

-- -----------------------------------------------------------------------------
-- Vital templates: which vitals a visit asks for, and the date of birth
-- -----------------------------------------------------------------------------
-- A template is a named list of vitals ("Cardiac camp", "Diabetes screening", "General OPD").
-- vitals holds the fixed ones by key (bp, pulse, temperature, spo2, weight, height, sugar) and the
-- extra ones by their vital_types id. A camp can have a default template; a visit remembers which
-- one it was recorded with. The template id on a visit is not a foreign key on purpose: visits saved
-- on a phone without internet are sent later and must not fail if the template was deleted meanwhile.
create sequence if not exists public.vital_templates_seq;
create table if not exists public.vital_templates (
  id          text primary key default 'vtpl_' || nextval('public.vital_templates_seq'),
  name        text not null,
  vitals      text[] not null default '{}',
  active      boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  constraint vital_templates_name_check check (length(trim(name)) > 0)
);
do $$ begin
  create unique index if not exists vital_templates_name_idx on public.vital_templates (lower(trim(name)));
exception when unique_violation then
  raise notice 'vital_templates_name_idx skipped: duplicate template names exist; remove them and run again.';
end $$;
alter table public.camps add column if not exists vital_template_id text references public.vital_templates (id) on delete set null;
alter table public.quick_visits add column if not exists vital_template_id text;

-- The date of birth, so the age is worked out instead of typed (age stays for people who do not know it).
alter table public.quick_visits add column if not exists date_of_birth date;
alter table public.quick_visits drop constraint if exists quick_visits_dob_check;
alter table public.quick_visits add constraint quick_visits_dob_check
  check (date_of_birth is null or (date_of_birth >= date '1900-01-01' and date_of_birth <= visit_date));

alter table public.vital_templates enable row level security;
drop policy if exists vital_templates_select on public.vital_templates;
drop policy if exists vital_templates_insert on public.vital_templates;
drop policy if exists vital_templates_update on public.vital_templates;
drop policy if exists vital_templates_delete on public.vital_templates;
create policy vital_templates_select on public.vital_templates for select to authenticated
  using ((select public.is_active_staff()));
create policy vital_templates_insert on public.vital_templates for insert to authenticated
  with check ((select public.has_role(array['Super Admin', 'Admin'])));
create policy vital_templates_update on public.vital_templates for update to authenticated
  using ((select public.has_role(array['Super Admin', 'Admin']))) with check ((select public.has_role(array['Super Admin', 'Admin'])));
create policy vital_templates_delete on public.vital_templates for delete to authenticated
  using ((select public.has_role(array['Super Admin', 'Admin'])));

-- -----------------------------------------------------------------------------
-- Quick visits: the doctor and staff, the payment method, and the bill
-- -----------------------------------------------------------------------------
-- Who saw the person and who helped (names are kept as they were that day; the ids are not foreign
-- keys so a visit saved on a phone without internet is never refused when it is sent later).
-- The structured findings of a test (a care note template) are kept inside tests.
alter table public.quick_visits add column if not exists doctor_staff_id        bigint;
alter table public.quick_visits add column if not exists doctor_name            text default '';
alter table public.quick_visits add column if not exists assisting_staff_ids    bigint[] not null default '{}';
alter table public.quick_visits add column if not exists assisting_staff_names  text[] not null default '{}';
alter table public.quick_visits add column if not exists fee_payment_method     text default '';

-- A fee on a quick visit is a bill like any other: it has a billing code (VIS-00001), shows in
-- Billing and in the day's collection, and can be printed as a receipt. The person need not be a
-- registered patient (patient_id is empty unless the visit is linked to a patient record).
alter table public.bills alter column patient_id drop not null;
alter table public.bills add column if not exists quick_visit_id text references public.quick_visits (id) on delete set null;
create unique index if not exists bills_quick_visit_idx on public.bills (quick_visit_id) where quick_visit_id is not null;

-- Keeps the visit's bill in step with the visit: created when a fee is entered, changed when the
-- fee, the tests or the payment change, and removed (if nothing was collected) when the fee goes to 0.
-- The bill is set to match the visit only when something differs, so this cannot loop with the
-- other direction below.
create or replace function public.quick_visit_sync_bill() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  bill record;
  tests_total numeric;
  test_names text;
  bill_items jsonb;
  paid boolean := coalesce(new.fee_paid, false);
  new_status text;
  new_pay_date text;
begin
  if coalesce(current_setting('seva.quick_visit_sync', true), '') = 'on' then return null; end if;
  select id, payment_status, payment_date into bill from public.bills where quick_visit_id = new.id;

  if coalesce(new.fee, 0) <= 0 then
    if bill.id is not null and coalesce(bill.payment_status, '') <> 'Paid' then
      perform set_config('seva.quick_visit_sync', 'on', true);
      delete from public.bills where id = bill.id;
      perform set_config('seva.quick_visit_sync', '', true);
    end if;
    return null;
  end if;
  if bill.id is not null and bill.payment_status = 'Cancelled' then return null; end if;

  select coalesce(sum((t ->> 'price')::numeric), 0), string_agg(t ->> 'name', ', ')
    into tests_total, test_names from jsonb_array_elements(coalesce(new.tests, '[]'::jsonb)) t;
  if tests_total = new.fee and test_names is not null then
    -- the fee is exactly the tests: one line for each
    select jsonb_agg(jsonb_build_object('id', 'qv-' || n, 'description', t ->> 'name', 'quantity', 1,
                                        'unitPrice', (t ->> 'price')::numeric, 'originalUnitPrice', (t ->> 'price')::numeric,
                                        'total', (t ->> 'price')::numeric) order by n)
      into bill_items from jsonb_array_elements(new.tests) with ordinality as e(t, n);
  else
    bill_items := jsonb_build_array(jsonb_build_object('id', 'qv-1',
      'description', 'Check-up fee' || coalesce(' (' || test_names || ')', ''), 'quantity', 1,
      'unitPrice', new.fee, 'originalUnitPrice', new.fee, 'total', new.fee));
  end if;
  new_status := case when paid then 'Paid' else 'Unpaid' end;
  -- Paid at the visit: dated the visit. Paid later (the visit is edited): dated the day it is marked.
  new_pay_date := case when not paid then null
                       when bill.payment_status = 'Paid' then bill.payment_date
                       when tg_op = 'INSERT' then to_char(new.visit_date, 'DD/MM/YYYY')
                       else to_char((now() at time zone 'Asia/Kolkata')::date, 'DD/MM/YYYY') end;

  perform set_config('seva.quick_visit_sync', 'on', true);
  if bill.id is null then
    insert into public.bills (patient_id, patient_name, bill_date, bill_type, bill_category, items, total_amount,
                              payment_method, payment_status, payment_date, quick_visit_id)
    values (new.converted_patient_id, new.name, to_char(new.visit_date, 'DD/MM/YYYY'), 'Treatment', 'Visit', bill_items, new.fee,
            case when paid then coalesce(new.fee_payment_method, '') else '' end, new_status, new_pay_date, new.id);
  else
    update public.bills set
      patient_id = new.converted_patient_id, patient_name = new.name, bill_date = to_char(new.visit_date, 'DD/MM/YYYY'),
      items = bill_items, total_amount = new.fee,
      payment_method = case when paid then coalesce(new.fee_payment_method, '') else '' end,
      payment_status = new_status, payment_date = new_pay_date
    where id = bill.id
      and (patient_id, patient_name, bill_date, items, total_amount, payment_method, payment_status, payment_date)
          is distinct from (new.converted_patient_id, new.name, to_char(new.visit_date, 'DD/MM/YYYY'), bill_items, new.fee,
                            case when paid then coalesce(new.fee_payment_method, '') else '' end, new_status, new_pay_date);
  end if;
  perform set_config('seva.quick_visit_sync', '', true);
  return null;
end
$$;
drop trigger if exists quick_visits_sync_bill on public.quick_visits;
create trigger quick_visits_sync_bill after insert or update on public.quick_visits
  for each row execute function public.quick_visit_sync_bill();

-- Deleting a visit (Super Admin and Admin only) takes its bill away if nothing was collected;
-- a bill that was paid stays as the record of the money.
create or replace function public.quick_visit_drop_bill() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.bills where quick_visit_id = old.id and coalesce(payment_status, '') <> 'Paid';
  return old;
end
$$;
drop trigger if exists quick_visits_drop_bill on public.quick_visits;
create trigger quick_visits_drop_bill before delete on public.quick_visits
  for each row execute function public.quick_visit_drop_bill();

-- Marking the bill Paid (or Unpaid) in Billing is carried back to the visit.
create or replace function public.bill_sync_quick_visit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('seva.quick_visit_sync', true), '') = 'on' then return null; end if;
  update public.quick_visits
     set fee_paid = (new.payment_status = 'Paid'), fee_payment_method = coalesce(new.payment_method, '')
   where id = new.quick_visit_id
     and (fee_paid is distinct from (new.payment_status = 'Paid') or fee_payment_method is distinct from coalesce(new.payment_method, ''));
  return null;
end
$$;
drop trigger if exists bills_sync_quick_visit on public.bills;
create trigger bills_sync_quick_visit after update of payment_status, payment_method on public.bills
  for each row when (new.quick_visit_id is not null
                     and (old.payment_status is distinct from new.payment_status or old.payment_method is distinct from new.payment_method))
  execute function public.bill_sync_quick_visit();

-- Visits recorded before this existed get their bill (it does nothing for a visit that has one already).
update public.quick_visits qv set fee = qv.fee
 where qv.fee > 0 and not exists (select 1 from public.bills b where b.quick_visit_id = qv.id);

-- -----------------------------------------------------------------------------
-- Vendor payments and stock returns
-- -----------------------------------------------------------------------------
-- A vendor bill is paid from Payments (payment type "Vendor Bills"): the payment lists the
-- invoices it settles, and each of them shows Paid, with the date, until that payment goes.
alter table public.payments add column if not exists purchase_invoice_ids text[] not null default '{}';
-- Vendor credit (stock returned to a vendor) deducted by a payment.
alter table public.payments add column if not exists applied_return_ids text[] not null default '{}';

create or replace function public.sync_invoice_payment() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  ids text[] := '{}';
begin
  if tg_op in ('UPDATE', 'DELETE') then ids := ids || old.purchase_invoice_ids; end if;
  if tg_op in ('INSERT', 'UPDATE') then ids := ids || new.purchase_invoice_ids; end if;
  if cardinality(ids) = 0 then return null; end if;
  update public.purchase_invoices i set
    payment_status = case when p.paid_on is null then 'Unpaid' else 'Paid' end,
    paid_on = p.paid_on
  from (select x.id, (select min(pay.paid_on) from public.payments pay where x.id = any (pay.purchase_invoice_ids)) as paid_on
        from (select distinct unnest(ids) as id) x) p
  where i.id = p.id
    and (i.payment_status, i.paid_on) is distinct from (case when p.paid_on is null then 'Unpaid' else 'Paid' end, p.paid_on);
  return null;
end
$$;
drop trigger if exists payments_sync_invoices on public.payments;
create trigger payments_sync_invoices after insert or update of purchase_invoice_ids, payment_date or delete on public.payments
  for each row execute function public.sync_invoice_payment();

-- Returns: stock given back by a patient (against a pharmacy bill) or sent back to a vendor
-- (from a batch). Each line moves stock in or out of its batch, so every return is traceable to
-- the batch it concerns. A patient return can refund money (recorded as a payment); a vendor
-- return is a credit to deduct when the vendor is paid. Returns are never edited; Super Admin
-- and Admin may delete one, which takes its stock movement back.
create sequence if not exists public.pharmacy_returns_seq;
create table if not exists public.pharmacy_returns (
  id                      text primary key default 'RET-' || lpad(nextval('public.pharmacy_returns_seq')::text, 4, '0'),
  kind                    text not null check (kind in ('Patient', 'Vendor')),
  return_date             date not null default ((now() at time zone 'Asia/Kolkata')::date),
  bill_id                 text references public.bills (id) on delete set null,
  patient_id              bigint,
  patient_name            text,
  vendor_id               text references public.vendors (id) on delete set null,
  vendor_name             text,
  reason                  text not null default '',
  amount                  numeric(12, 2) not null default 0 check (amount >= 0), -- refunded to the patient / credit from the vendor
  refund_method           text default '',
  refund_payment_id       text references public.payments (id) on delete set null,
  credit_payment_id       text references public.payments (id) on delete set null,
  notes                   text,
  recorded_by_staff_id    bigint references public.staff (id) on delete set null,
  recorded_by_staff_name  text,
  created_at              timestamptz not null default now()
);
create table if not exists public.pharmacy_return_lines (
  id             bigint generated always as identity primary key,
  return_id      text not null references public.pharmacy_returns (id) on delete cascade,
  medication_id  text not null references public.medications (id) on delete restrict,
  batch_id       bigint references public.stock_batches (id) on delete restrict,
  quantity       numeric(12, 2) not null check (quantity > 0),
  restock        boolean not null default true,        -- patient returns: false = thrown away, not put back in stock
  unit_amount    numeric(12, 2) not null default 0 check (unit_amount >= 0)
);
create index if not exists pharmacy_return_lines_return_idx on public.pharmacy_return_lines (return_id);
create index if not exists pharmacy_return_lines_batch_idx on public.pharmacy_return_lines (batch_id) where batch_id is not null;
create index if not exists pharmacy_returns_date_idx on public.pharmacy_returns (return_date desc);
create index if not exists pharmacy_returns_bill_idx on public.pharmacy_returns (bill_id) where bill_id is not null;

-- Who recorded it, the names as they were, and the refund payment (the pharmacist records the
-- return; the payment is made here so it shows in Payments with its method).
create or replace function public.stamp_pharmacy_return() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  pay_id text;
begin
  if auth.role() is distinct from 'service_role' then
    new.recorded_by_staff_id := public.current_staff_id();
    new.recorded_by_staff_name := (select name from public.staff where id = new.recorded_by_staff_id);
  end if;
  if new.kind = 'Patient' then
    if new.bill_id is null then raise exception 'Choose the pharmacy bill the medicine was given on.'; end if;
    select b.patient_id, b.patient_name into new.patient_id, new.patient_name
    from public.bills b where b.id = new.bill_id and b.bill_type = 'Pharmacy';
    if new.patient_name is null then raise exception 'That is not a pharmacy bill.'; end if;
    new.vendor_id := null; new.vendor_name := null;
    if new.amount > 0 and coalesce(new.refund_method, '') <> '' then
      insert into public.payments (payment_date, payment_type, payee_name, payee_type, associated_patient_ids, description,
                                   amount, payment_method, recorded_by_staff_id, recorded_by_staff_name)
      values (to_char(new.return_date, 'DD/MM/YYYY'), 'Refund', new.patient_name, 'Other',
              case when new.patient_id is null then '{}' else array[new.patient_id] end,
              'Refund for medicine returned on bill ' || new.bill_id, new.amount, new.refund_method,
              new.recorded_by_staff_id, new.recorded_by_staff_name)
      returning id into pay_id;
      new.refund_payment_id := pay_id;
    end if;
  else
    if new.vendor_id is null then raise exception 'Choose the vendor the stock goes back to.'; end if;
    new.vendor_name := (select name from public.vendors where id = new.vendor_id);
    new.bill_id := null; new.patient_id := null; new.patient_name := null;
    new.refund_method := ''; new.refund_payment_id := null;
  end if;
  return new;
end
$$;
drop trigger if exists pharmacy_returns_stamp on public.pharmacy_returns;
create trigger pharmacy_returns_stamp before insert on public.pharmacy_returns
  for each row execute function public.stamp_pharmacy_return();

-- Each line puts stock back into its batch (patient) or takes it out of it (vendor), after checking
-- it is a real quantity: no more than was given on the bill, and no more than the batch holds.
create or replace function public.apply_return_line() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r public.pharmacy_returns;
  given numeric;
  back numeric;
  have numeric;
begin
  select * into r from public.pharmacy_returns where id = new.return_id;
  if new.batch_id is not null and not exists (
       select 1 from public.stock_batches sb where sb.id = new.batch_id and sb.medication_id = new.medication_id for update) then
    raise exception 'That batch is not a batch of this medicine.';
  end if;
  if r.kind = 'Patient' then
    select coalesce(-sum(sm.quantity), 0) into given from public.stock_movements sm
    where sm.source_type = 'bill' and sm.source_id = r.bill_id and sm.reason = 'dispensed'
      and sm.medication_id = new.medication_id and sm.batch_id is not distinct from new.batch_id;
    select coalesce(sum(l.quantity), 0) into back from public.pharmacy_return_lines l join public.pharmacy_returns x on x.id = l.return_id
    where x.kind = 'Patient' and x.bill_id = r.bill_id and l.medication_id = new.medication_id
      and l.batch_id is not distinct from new.batch_id and l.id <> new.id;
    if new.quantity > given - back then
      raise exception 'Only % of this medicine can still be returned on that bill.', greatest(given - back, 0);
    end if;
    if new.restock then
      insert into public.stock_movements (medication_id, batch_id, quantity, reason, source_type, source_id, moved_on, note,
                                          recorded_by_staff_id, recorded_by_staff_name)
      values (new.medication_id, new.batch_id, new.quantity, 'patient_return', 'return', r.id, r.return_date,
              'Returned by ' || coalesce(r.patient_name, 'patient') || ' · bill ' || r.bill_id, r.recorded_by_staff_id, r.recorded_by_staff_name);
    end if;
  else
    have := coalesce((select sum(x.quantity) from public.stock_movements x
                      where x.medication_id = new.medication_id and x.batch_id is not distinct from new.batch_id), 0);
    if new.quantity > have then
      raise exception 'Only % is left to send back.', greatest(have, 0);
    end if;
    insert into public.stock_movements (medication_id, batch_id, quantity, reason, source_type, source_id, moved_on, note,
                                        recorded_by_staff_id, recorded_by_staff_name)
    values (new.medication_id, new.batch_id, -new.quantity, 'vendor_return', 'return', r.id, r.return_date,
            'Returned to ' || coalesce(r.vendor_name, 'vendor') || coalesce(' · ' || nullif(r.reason, ''), ''), r.recorded_by_staff_id, r.recorded_by_staff_name);
  end if;
  return null;
end
$$;
drop trigger if exists pharmacy_return_lines_apply on public.pharmacy_return_lines;
create trigger pharmacy_return_lines_apply after insert on public.pharmacy_return_lines
  for each row execute function public.apply_return_line();

create or replace function public.drop_return_stock() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.stock_movements where source_type = 'return' and source_id = old.id;
  return old;
end
$$;
drop trigger if exists pharmacy_returns_drop_stock on public.pharmacy_returns;
create trigger pharmacy_returns_drop_stock before delete on public.pharmacy_returns
  for each row execute function public.drop_return_stock();

-- A payment that deducts vendor credit marks those returns as applied (and frees them when it goes or changes).
create or replace function public.sync_return_credit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    update public.pharmacy_returns set credit_payment_id = null
    where credit_payment_id = new.id and not (id = any (new.applied_return_ids));
  end if;
  if cardinality(new.applied_return_ids) > 0 then
    update public.pharmacy_returns set credit_payment_id = new.id
    where kind = 'Vendor' and id = any (new.applied_return_ids) and credit_payment_id is null;
  end if;
  return null;
end
$$;
drop trigger if exists payments_sync_credit on public.payments;
create trigger payments_sync_credit after insert or update of applied_return_ids on public.payments
  for each row execute function public.sync_return_credit();

alter table public.pharmacy_returns enable row level security;
alter table public.pharmacy_return_lines enable row level security;
drop policy if exists pharmacy_returns_select on public.pharmacy_returns;
drop policy if exists pharmacy_returns_insert on public.pharmacy_returns;
drop policy if exists pharmacy_returns_delete on public.pharmacy_returns;
create policy pharmacy_returns_select on public.pharmacy_returns for select to authenticated
  using ((select public.page_allowed('returns')));
create policy pharmacy_returns_insert on public.pharmacy_returns for insert to authenticated
  with check ((select public.page_allowed('returns')));
create policy pharmacy_returns_delete on public.pharmacy_returns for delete to authenticated
  using ((select public.has_role(array['Super Admin', 'Admin'])));
drop policy if exists pharmacy_return_lines_select on public.pharmacy_return_lines;
drop policy if exists pharmacy_return_lines_insert on public.pharmacy_return_lines;
create policy pharmacy_return_lines_select on public.pharmacy_return_lines for select to authenticated
  using ((select public.page_allowed('returns')));
create policy pharmacy_return_lines_insert on public.pharmacy_return_lines for insert to authenticated
  with check ((select public.page_allowed('returns')));
grant select, insert, delete on public.pharmacy_returns, public.pharmacy_return_lines to authenticated;

-- Records a return and its lines together, so a refused line leaves nothing behind. It runs as the
-- caller, so the access rules above apply.
create or replace function public.record_pharmacy_return(header jsonb, lines jsonb) returns text
language plpgsql security invoker set search_path = public as $$
declare
  rid text;
  l jsonb;
begin
  if jsonb_typeof(lines) <> 'array' or jsonb_array_length(lines) = 0 then
    raise exception 'Add at least one medicine to return.';
  end if;
  insert into public.pharmacy_returns (kind, return_date, bill_id, vendor_id, reason, amount, refund_method, notes)
  values (header->>'kind', coalesce(nullif(header->>'returnDate', '')::date, (now() at time zone 'Asia/Kolkata')::date),
          nullif(header->>'billId', ''), nullif(header->>'vendorId', ''), coalesce(header->>'reason', ''),
          coalesce(nullif(header->>'amount', '')::numeric, 0), coalesce(header->>'refundMethod', ''), nullif(header->>'notes', ''))
  returning id into rid;
  for l in select value from jsonb_array_elements(lines) loop
    insert into public.pharmacy_return_lines (return_id, medication_id, batch_id, quantity, restock, unit_amount)
    values (rid, l->>'medicationId', nullif(l->>'batchId', '')::bigint, (l->>'quantity')::numeric,
            coalesce((l->>'restock')::boolean, true), coalesce(nullif(l->>'unitAmount', '')::numeric, 0));
  end loop;
  return rid;
end
$$;

-- The dispensed report with what each batch cost and what came back.
create or replace view public.pharmacy_dispensed_report with (security_invoker = true) as
select b.id as bill_id, b.billing_code, b.billed_on as dispensed_on, b.patient_id, b.patient_name, b.payment_status,
       b.processed_by_staff_name as dispensed_by,
       sm.medication_id, coalesce(it.item->>'description', med.name) as medicine, coalesce(it.item->>'drugSchedule', '') as drug_schedule,
       -sm.quantity as quantity,
       case when it.item->>'unitPrice' ~ '^-?[0-9.]+$' then (it.item->>'unitPrice')::numeric end as selling_price,
       case when it.item->>'originalUnitPrice' ~ '^-?[0-9.]+$' then (it.item->>'originalUnitPrice')::numeric end as list_price,
       sb.id as batch_id, sb.batch_no, sb.expiry_date, sb.manufacturer, sb.hsn_code, sb.pack, sb.mrp, sb.gst_percent,
       sb.purchase_rate, sb.vendor_name as supplier, sb.invoice_number, sb.invoice_date,
       -- what the batch cost us per unit and for the quantity given (empty when no batch was recorded), and how much of it came back
       sb.unit_cost, round(-sm.quantity * sb.unit_cost, 2) as cost_amount,
       coalesce((select sum(l.quantity) from public.pharmacy_return_lines l join public.pharmacy_returns r on r.id = l.return_id
                 where r.kind = 'Patient' and r.bill_id = b.id and l.medication_id = sm.medication_id
                   and l.batch_id is not distinct from sm.batch_id), 0) as returned_quantity
from public.stock_movements sm
join public.bills b on b.id = sm.source_id
join public.medications med on med.id = sm.medication_id
left join lateral (
  select i as item from jsonb_array_elements(case when jsonb_typeof(b.items) = 'array' then b.items else '[]'::jsonb end) i
  where i->>'medicationId' = sm.medication_id or lower(trim(i->>'description')) = lower(trim(med.name))
  limit 1
) it on true
left join public.stock_batches sb on sb.id = sm.batch_id
where sm.source_type = 'bill' and sm.reason = 'dispensed';

-- -----------------------------------------------------------------------------
-- Vendors by category, and the pharmacy / materials lists built from vendor bills
-- -----------------------------------------------------------------------------
-- A supplier sells Pharmacy items, Materials, or Other things (any mix). A vendor bill has one of
-- those categories too. Recording a bill adds the vendor, and each medicine or material on it,
-- to the lists when they are not there yet (see record_vendor_bill below).
alter table public.vendors add column if not exists categories text[] not null default '{Pharmacy}';
alter table public.vendors drop constraint if exists vendors_categories_check;
alter table public.vendors add constraint vendors_categories_check
  check (cardinality(categories) > 0 and categories <@ array['Pharmacy', 'Material', 'Other']);
alter table public.purchase_invoices add column if not exists category text not null default 'Pharmacy';
alter table public.purchase_invoices drop constraint if exists purchase_invoices_category_check;
alter table public.purchase_invoices add constraint purchase_invoices_category_check check (category in ('Pharmacy', 'Material', 'Other'));

-- The list price is typed by hand and may stay empty; the cost comes from the latest vendor bill;
-- the selling price is worked out at billing (list price less the discount given).
alter table public.medications alter column list_price drop default;

-- Lines of a Material or Other bill (a Pharmacy bill's lines are stock_batches). A material line adds
-- to that material's stock; an Other line (no material) only records what was bought.
create table if not exists public.purchase_invoice_items (
  id                bigint generated always as identity primary key,
  invoice_id        text not null references public.purchase_invoices (id) on delete cascade,
  material_id       text references public.materials (id) on delete restrict,
  product_name      text not null,                      -- as printed on the invoice
  hsn_code          text default '',
  unit              text default '',
  batch_no          text default '',                    -- optional for materials
  expiry_date       date,                               -- optional for materials
  quantity          numeric(12, 2) not null,
  free_quantity     numeric(12, 2) not null default 0,
  purchase_rate     numeric(12, 2) not null default 0,  -- per unit, before discount and tax
  discount_percent  numeric(6, 2) not null default 0,
  gst_percent       numeric(5, 2) not null default 0,
  line_amount       numeric(12, 2) not null default 0,  -- quantity x rate after discount, before tax
  unit_cost         numeric(12, 4) not null default 0,  -- line amount over everything received
  created_at        timestamptz not null default now()
);
alter table public.purchase_invoice_items add column if not exists mrp numeric(12, 2);  -- per unit, as printed (optional)
alter table public.purchase_invoice_items drop constraint if exists purchase_invoice_items_check;
alter table public.purchase_invoice_items add constraint purchase_invoice_items_check
  check (quantity > 0 and free_quantity >= 0 and purchase_rate >= 0 and discount_percent between 0 and 100 and gst_percent between 0 and 100);
create index if not exists purchase_invoice_items_invoice_idx on public.purchase_invoice_items (invoice_id);
create unique index if not exists purchase_invoice_items_material_idx on public.purchase_invoice_items (invoice_id, material_id) where material_id is not null;

create or replace function public.stamp_invoice_item() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.product_name := trim(new.product_name);
  new.line_amount := round(new.quantity * new.purchase_rate * (1 - new.discount_percent / 100), 2);
  new.unit_cost := round(new.line_amount / (new.quantity + new.free_quantity), 4);
  return new;
end
$$;
drop trigger if exists purchase_invoice_items_stamp on public.purchase_invoice_items;
create trigger purchase_invoice_items_stamp before insert on public.purchase_invoice_items
  for each row execute function public.stamp_invoice_item();

-- A material line is a stock-in row (like a batch), and sets the material's cost from the latest bill.
create or replace function public.sync_item_stock() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  inv public.purchase_invoices;
begin
  if new.material_id is null then return new; end if;
  select * into inv from public.purchase_invoices where id = new.invoice_id;
  insert into public.stock_movements
    (material_id, quantity, unit_cost, reason, source_type, source_id, moved_on, note, recorded_by_staff_id, recorded_by_staff_name)
  values (new.material_id, new.quantity + new.free_quantity, new.unit_cost, 'purchase', 'invoice', new.invoice_id, inv.invoice_date,
          'Invoice ' || inv.invoice_number || ' · ' || inv.vendor_name, inv.recorded_by_staff_id, inv.recorded_by_staff_name);
  update public.materials m set
    cost_price = case when exists (select 1 from public.purchase_invoice_items o join public.purchase_invoices oi on oi.id = o.invoice_id
                                   where o.material_id = new.material_id and o.id <> new.id and (oi.invoice_date, o.id) > (inv.invoice_date, new.id))
                      then m.cost_price else new.unit_cost end,
    list_price = case when new.mrp is null
                        or exists (select 1 from public.purchase_invoice_items o join public.purchase_invoices oi on oi.id = o.invoice_id
                                   where o.material_id = new.material_id and o.id <> new.id and o.mrp is not null and (oi.invoice_date, o.id) > (inv.invoice_date, new.id))
                      then m.list_price else new.mrp end,
    hsn_code = coalesce(nullif(m.hsn_code, ''), nullif(new.hsn_code, ''), m.hsn_code)
  where m.id = new.material_id;
  return new;
end
$$;
drop trigger if exists purchase_invoice_items_sync_stock on public.purchase_invoice_items;
create trigger purchase_invoice_items_sync_stock after insert on public.purchase_invoice_items
  for each row execute function public.sync_item_stock();

-- Deleting a line (or its invoice) takes its stock-in back out, unless that would leave less than was used.
create or replace function public.remove_item_stock() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  have numeric;
begin
  if old.material_id is null then return old; end if;
  select coalesce(sum(quantity), 0) into have from public.stock_movements where material_id = old.material_id;
  if have - (old.quantity + old.free_quantity) < 0 then
    raise exception 'Invoice line "%" cannot be removed: part of it has already been used.', old.product_name;
  end if;
  delete from public.stock_movements
  where ctid = (select ctid from public.stock_movements where material_id = old.material_id and source_type = 'invoice' and source_id = old.invoice_id limit 1);
  return old;
end
$$;
drop trigger if exists purchase_invoice_items_remove_stock on public.purchase_invoice_items;
create trigger purchase_invoice_items_remove_stock before delete on public.purchase_invoice_items
  for each row execute function public.remove_item_stock();

-- A bought batch sets the medicine's cost (latest bill wins) and fills in its manufacturer and HSN code when empty.
create or replace function public.update_item_from_batch() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.medications m set
    cost_price = case when exists (select 1 from public.stock_batches o
                                   where o.medication_id = new.medication_id and o.id <> new.id and (o.invoice_date, o.id) > (new.invoice_date, new.id))
                      then m.cost_price else round(new.unit_cost, 2) end,
    -- The MRP printed on the latest bill that has one is the medicine's list price (MRP).
    list_price = case when new.mrp is null
                        or exists (select 1 from public.stock_batches o
                                   where o.medication_id = new.medication_id and o.id <> new.id and o.mrp is not null and (o.invoice_date, o.id) > (new.invoice_date, new.id))
                      then m.list_price else new.mrp end,
    manufacturer = coalesce(nullif(m.manufacturer, ''), nullif(new.manufacturer, ''), m.manufacturer),
    hsn_code = coalesce(nullif(m.hsn_code, ''), nullif(new.hsn_code, ''), m.hsn_code)
  where m.id = new.medication_id;
  return null;
end
$$;
drop trigger if exists stock_batches_update_item on public.stock_batches;
create trigger stock_batches_update_item after insert on public.stock_batches
  for each row execute function public.update_item_from_batch();

alter table public.purchase_invoice_items enable row level security;
drop policy if exists purchase_invoice_items_select on public.purchase_invoice_items;
drop policy if exists purchase_invoice_items_insert on public.purchase_invoice_items;
drop policy if exists purchase_invoice_items_delete on public.purchase_invoice_items;
create policy purchase_invoice_items_select on public.purchase_invoice_items for select to authenticated
  using ((select public.is_active_staff()));
create policy purchase_invoice_items_insert on public.purchase_invoice_items for insert to authenticated
  with check ((select public.page_allowed('vendorBills')));
create policy purchase_invoice_items_delete on public.purchase_invoice_items for delete to authenticated
  using ((select public.has_role(array['Super Admin', 'Admin'])));
grant select, insert, delete on public.purchase_invoice_items to authenticated;
-- Whoever may record invoices can delete one that has no lines (batches or items).
drop policy if exists purchase_invoices_delete on public.purchase_invoices;
create policy purchase_invoices_delete on public.purchase_invoices for delete to authenticated
  using ((select public.has_role(array['Super Admin', 'Admin']))
         or ((select public.page_allowed('vendorBills'))
             and not exists (select 1 from public.stock_batches sb where sb.invoice_id = purchase_invoices.id)
             and not exists (select 1 from public.purchase_invoice_items it where it.invoice_id = purchase_invoices.id)));

-- Records a vendor bill in one step: the vendor (added when new, matched by GSTIN or name), each
-- medicine or material on it (added to the Pharmacy / Materials list when new, matched by name and
-- unit), the invoice and its lines. A refused line leaves nothing behind. It runs with the rights
-- of the pharmacy / stores because Accounts may record bills but not edit the lists directly.
--   vendor:  {id?, name, gstin, drugLicences, address, phone}
--   invoice: {category, invoiceNumber, invoiceDate, subTotal, discountAmount, taxableAmount, gstAmount, rounding, totalAmount, notes}
--   lines:   Pharmacy: {medicationId?, productName, unit, hsnCode, manufacturer, pack, batchNo, expiryDate, mrp, quantity, freeQuantity, purchaseRate, discountPercent, gstPercent}
--            Material / Other: {materialId?, productName, unit, hsnCode, batchNo?, expiryDate?, quantity, freeQuantity, purchaseRate, discountPercent, gstPercent}
create or replace function public.record_vendor_bill(vendor jsonb, invoice jsonb, lines jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare
  cat text := coalesce(nullif(invoice->>'category', ''), 'Pharmacy');
  v public.vendors;
  vname text := trim(coalesce(vendor->>'name', ''));
  vgstin text := trim(coalesce(vendor->>'gstin', ''));
  inv_id text;
  l jsonb;
  iname text;
  iunit text;
  item_id text;
begin
  if not public.page_allowed('vendorBills') then raise exception 'You are not allowed to record vendor bills.'; end if;
  if cat not in ('Pharmacy', 'Material', 'Other') then raise exception 'Choose Pharmacy, Material or Other for this bill.'; end if;
  if jsonb_typeof(lines) <> 'array' or jsonb_array_length(lines) = 0 then raise exception 'Add at least one line.'; end if;

  -- The vendor: the one chosen, else one with the same GSTIN or name, else a new one.
  if nullif(vendor->>'id', '') is not null then
    select * into v from public.vendors where id = vendor->>'id';
  end if;
  if v.id is null and vgstin <> '' then
    select * into v from public.vendors where upper(trim(gstin)) = upper(vgstin) limit 1;
  end if;
  if v.id is null and vname <> '' then
    select * into v from public.vendors where lower(trim(name)) = lower(vname) limit 1;
  end if;
  if v.id is null then
    if vname = '' then raise exception 'Vendor name is required.'; end if;
    insert into public.vendors (name, gstin, drug_licence_numbers, address, phone_number, categories)
    values (vname, vgstin, trim(coalesce(vendor->>'drugLicences', '')), trim(coalesce(vendor->>'address', '')), trim(coalesce(vendor->>'phone', '')), array[cat])
    returning * into v;
  elsif not (cat = any (v.categories)) then
    update public.vendors set categories = categories || cat where id = v.id returning * into v;
  end if;

  insert into public.purchase_invoices
    (vendor_id, vendor_name, vendor_gstin, vendor_drug_licences, category, invoice_number, invoice_date, bill_type, payment_status,
     sub_total, discount_amount, taxable_amount, gst_amount, rounding, total_amount, notes, attachments)
  values (v.id, v.name, coalesce(nullif(vgstin, ''), v.gstin, ''), coalesce(nullif(trim(coalesce(vendor->>'drugLicences', '')), ''), v.drug_licence_numbers, ''), cat,
          invoice->>'invoiceNumber', (invoice->>'invoiceDate')::date, 'Credit', 'Unpaid',
          coalesce(nullif(invoice->>'subTotal', '')::numeric, 0), coalesce(nullif(invoice->>'discountAmount', '')::numeric, 0),
          coalesce(nullif(invoice->>'taxableAmount', '')::numeric, 0), coalesce(nullif(invoice->>'gstAmount', '')::numeric, 0),
          coalesce(nullif(invoice->>'rounding', '')::numeric, 0), coalesce(nullif(invoice->>'totalAmount', '')::numeric, 0),
          nullif(invoice->>'notes', ''),
          coalesce((select array_agg(a) from jsonb_array_elements_text(coalesce(invoice->'attachments', '[]'::jsonb)) a), '{}'))
  returning id into inv_id;

  for l in select value from jsonb_array_elements(lines) loop
    iname := trim(coalesce(l->>'productName', ''));
    iunit := coalesce(nullif(trim(coalesce(l->>'unit', '')), ''), 'unit');
    if coalesce(nullif(l->>'quantity', '')::numeric, 0) <= 0 then
      raise exception 'Line "%": quantity must be more than zero.', coalesce(nullif(iname, ''), 'item');
    end if;
    if coalesce(nullif(l->>'purchaseRate', '')::numeric, 0) < 0 then
      raise exception 'Line "%": the rate cannot be negative.', coalesce(nullif(iname, ''), 'item');
    end if;
    if cat = 'Pharmacy' and (nullif(trim(coalesce(l->>'batchNo', '')), '') is null or nullif(l->>'expiryDate', '') is null) then
      raise exception 'Line "%": a batch number and expiry date are needed for medicines.', coalesce(nullif(iname, ''), 'item');
    end if;
    if cat = 'Pharmacy' then
      item_id := nullif(l->>'medicationId', '');
      if item_id is null then
        if iname = '' then raise exception 'Every line needs a medicine name.'; end if;
        select id into item_id from public.medications where lower(trim(name)) = lower(iname) and lower(trim(coalesce(unit_of_measure, ''))) = lower(iunit) limit 1;
        if item_id is null then
          insert into public.medications (name, treatment, list_price, unit_of_measure, manufacturer, hsn_code)
          values (iname, '', null, iunit, trim(coalesce(l->>'manufacturer', '')), trim(coalesce(l->>'hsnCode', '')))
          returning id into item_id;
        end if;
      end if;
      insert into public.stock_batches
        (invoice_id, medication_id, product_name, hsn_code, manufacturer, pack, batch_no, expiry_date, mrp, quantity, free_quantity,
         purchase_rate, discount_percent, gst_percent)
      values (inv_id, item_id, coalesce(nullif(iname, ''), (select name from public.medications where id = item_id)), trim(coalesce(l->>'hsnCode', '')),
              trim(coalesce(l->>'manufacturer', '')), trim(coalesce(l->>'pack', '')), l->>'batchNo', (l->>'expiryDate')::date, nullif(l->>'mrp', '')::numeric,
              (l->>'quantity')::numeric, coalesce(nullif(l->>'freeQuantity', '')::numeric, 0), coalesce(nullif(l->>'purchaseRate', '')::numeric, 0),
              coalesce(nullif(l->>'discountPercent', '')::numeric, 0), coalesce(nullif(l->>'gstPercent', '')::numeric, 0));
    else
      if iname = '' then raise exception 'Every line needs a name.'; end if;
      item_id := null;
      if cat = 'Material' then
        item_id := nullif(l->>'materialId', '');
        if item_id is null then
          select id into item_id from public.materials where lower(trim(name)) = lower(iname) limit 1;
          if item_id is null then
            insert into public.materials (name, category, unit_of_measure, list_price, hsn_code)
            values (iname, '', iunit, null, trim(coalesce(l->>'hsnCode', '')))
            returning id into item_id;
          end if;
        end if;
      end if;
      insert into public.purchase_invoice_items
        (invoice_id, material_id, product_name, hsn_code, unit, batch_no, expiry_date, mrp, quantity, free_quantity, purchase_rate, discount_percent, gst_percent)
      values (inv_id, item_id, iname, trim(coalesce(l->>'hsnCode', '')), iunit, trim(coalesce(l->>'batchNo', '')), nullif(l->>'expiryDate', '')::date, nullif(l->>'mrp', '')::numeric,
              (l->>'quantity')::numeric, coalesce(nullif(l->>'freeQuantity', '')::numeric, 0), coalesce(nullif(l->>'purchaseRate', '')::numeric, 0),
              coalesce(nullif(l->>'discountPercent', '')::numeric, 0), coalesce(nullif(l->>'gstPercent', '')::numeric, 0));
    end if;
  end loop;
  return inv_id;
end
$$;
grant execute on function public.record_vendor_bill(jsonb, jsonb, jsonb) to authenticated;

-- -----------------------------------------------------------------------------
-- Medicines prescribed on a quick visit go to the pharmacy
-- -----------------------------------------------------------------------------
-- A quick visit lists the medicines prescribed ([{medicationId, medicationName, dosage}]). They
-- become an ordinary pharmacy order that the pharmacy dispenses from the usual batch stock, which
-- makes a separate pharmacy bill. The person need not be a registered patient: the order then
-- belongs to the visit (quick_visit_id) and carries the name.
alter table public.quick_visits add column if not exists medicines jsonb not null default '[]'::jsonb;
alter table public.pharmacy_orders alter column patient_id drop not null;
alter table public.pharmacy_orders add column if not exists quick_visit_id text references public.quick_visits (id) on delete set null;
alter table public.pharmacy_orders add column if not exists patient_name text;
create unique index if not exists pharmacy_orders_visit_open_idx on public.pharmacy_orders (quick_visit_id) where quick_visit_id is not null and status = 'Requested';
create index if not exists pharmacy_orders_visit_idx on public.pharmacy_orders (quick_visit_id) where quick_visit_id is not null;
-- A walk-in sale: medicines sold over the counter to someone who is not a patient of the hospital,
-- often on a prescription written elsewhere. It is made by the pharmacy and dispensed like any order.
alter table public.pharmacy_orders add column if not exists walk_in boolean not null default false;
alter table public.pharmacy_orders add column if not exists customer_mobile text;
alter table public.pharmacy_orders add column if not exists prescriber text;
alter table public.pharmacy_orders drop constraint if exists pharmacy_orders_who_check;
alter table public.pharmacy_orders add constraint pharmacy_orders_who_check
  check (patient_id is not null or quick_visit_id is not null or walk_in);
do $$ begin
  alter table public.pharmacy_orders add constraint pharmacy_orders_walk_in_check
    check (not walk_in or length(trim(coalesce(patient_name, ''))) > 0);
exception when duplicate_object then null; end $$;

-- Keeps the visit's open pharmacy order in step with its medicines: sent when medicines are added,
-- changed while it is still waiting, withdrawn when they are all removed. Once the pharmacy has
-- dispensed it, the visit's medicines no longer make another order.
create or replace function public.quick_visit_sync_order() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  meds jsonb := coalesce(new.medicines, '[]'::jsonb);
  open_id uuid;
  done_id uuid;
begin
  if jsonb_typeof(meds) <> 'array' then return null; end if;
  select id into open_id from public.pharmacy_orders where quick_visit_id = new.id and status = 'Requested';
  if jsonb_array_length(meds) = 0 then
    if open_id is not null then update public.pharmacy_orders set status = 'Cancelled' where id = open_id; end if;
    return null;
  end if;
  if open_id is not null then
    update public.pharmacy_orders set items = meds, patient_id = new.converted_patient_id, patient_name = new.name
     where id = open_id and (items is distinct from meds or patient_id is distinct from new.converted_patient_id or patient_name is distinct from new.name);
    return null;
  end if;
  select id into done_id from public.pharmacy_orders where quick_visit_id = new.id and status = 'Dispensed' limit 1;
  if done_id is null then
    insert into public.pharmacy_orders (patient_id, quick_visit_id, patient_name, items, notes, requested_by_staff_id)
    values (new.converted_patient_id, new.id, new.name, meds, 'From a quick visit' || case when new.advice <> '' then ': ' || new.advice else '' end, new.created_by_staff_id);
  end if;
  return null;
end
$$;
drop trigger if exists quick_visits_sync_order on public.quick_visits;
create trigger quick_visits_sync_order after insert or update of medicines, converted_patient_id, name on public.quick_visits
  for each row execute function public.quick_visit_sync_order();

-- The pharmacists are told about a new order by the visitor's name when there is no patient record.
create or replace function public.notify_pharmacy_events() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  name text := coalesce((select first_name || ' ' || last_name from public.patients where id = new.patient_id), new.patient_name, 'Quick visit');
  medicines text := (select string_agg(item ->> 'medicationName', ', ') from jsonb_array_elements(new.items) item);
  link text := case when new.patient_id is null then '/pharmacy-orders' else '/patients/' || lpad(new.patient_id::text, 3, '0') end;
begin
  if new.walk_in then return null; end if;
  if tg_op = 'INSERT' then
    perform public.notify(public.staff_for_duty('dispense'), 'pharmacy_order', 'New pharmacy order', name || ' · ' || coalesce(medicines, ''), '/pharmacy-orders');
  elsif old.status is distinct from 'Dispensed' and new.status = 'Dispensed' then
    perform public.notify(array[new.requested_by_staff_id], 'dispensed', 'Medicines dispensed', name || ' · ' || coalesce(medicines, ''), case when new.patient_id is null then '/pharmacy-orders' else link || '?tab=medicines' end);
  end if;
  return null;
exception when others then
  return null;
end
$$;

-- -----------------------------------------------------------------------------
-- Speed for the everyday screens
-- -----------------------------------------------------------------------------
-- Quick visits are read newest first, usually for a date range: one index serves the order and the range.
create index if not exists quick_visits_date_created_idx on public.quick_visits (visit_date desc, created_at desc);
drop index if exists public.quick_visits_date_idx;
-- "Collected today / this month" reads Paid bills by the day they were paid.
create index if not exists bills_paid_on_idx on public.bills ((public.parse_dmy(payment_date))) where payment_status = 'Paid';
-- The unpaid and partly paid bills (billing list filter, dashboard, patient pages).
create index if not exists bills_open_idx on public.bills (patient_id) where payment_status in ('Unpaid', 'Partially Paid');
-- People seen per camp, counted in the database instead of reading every visit.
create or replace function public.camp_visit_counts() returns table (camp_id text, visits bigint)
language sql stable security invoker set search_path = public as $$
  select camp_id, count(*) from public.quick_visits where camp_id is not null group by camp_id
$$;
revoke all on function public.camp_visit_counts() from public;
grant execute on function public.camp_visit_counts() to authenticated;

-- Tell the API to pick up the changes straight away.
notify pgrst, 'reload schema';
