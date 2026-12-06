-- STAGING ONLY. Creates one sign-in for each role, so you can log in as each and test what
-- they can see. Run in the Supabase SQL Editor AFTER the schema. Safe to run again: existing
-- emails are skipped. Never run this on a real hospital's database.
--
-- 1. Change the password and (if you like) the email domain below.
-- 2. Sign in with e.g. super.admin@seva-staging.test and that password.

do $$
declare
  test_password text := 'ChangeMe-2026!';          -- <-- choose your own (8+ characters)
  email_domain  text := 'seva-staging.test';
  r record;
  uid uuid;
  addr text;
begin
  for r in select * from (values
    ('Super Admin',    'Super Admin'),
    ('Admin',          'Admin'),
    ('Doctor',         'Doctor'),
    ('Nurse',          'Nurse'),
    ('Receptionist',   'Receptionist'),
    ('Accounts',       'Accounts'),
    ('Lab Technician', 'Lab Technician'),
    ('Pharmacist',     'Pharmacist')
  ) as v(role, label)
  loop
    addr := lower(replace(r.role, ' ', '.')) || '@' || email_domain;
    if exists (select 1 from auth.users where email = addr) or exists (select 1 from public.staff where email = addr) then
      raise notice 'Skipped % (already exists)', addr;
      continue;
    end if;

    uid := gen_random_uuid();
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change, email_change_token_new,
      email_change_token_current, phone_change, phone_change_token, reauthentication_token
    ) values (
      '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', addr,
      extensions.crypt(test_password, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', '{}', now(), now(),
      '', '', '', '', '', '', '', ''
    );
    insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), uid, uid::text, 'email',
            jsonb_build_object('sub', uid::text, 'email', addr, 'email_verified', true), now(), now(), now());
    insert into public.staff (auth_user_id, name, email, role, phone_number, hire_date)
    values (uid, 'Test ' || r.label, addr, r.role, '', to_char(current_date, 'DD/MM/YYYY'));
    raise notice 'Created % (%)', addr, r.role;
  end loop;
end $$;

select name, email, role from public.staff where email like '%@seva-staging.test' order by id;
