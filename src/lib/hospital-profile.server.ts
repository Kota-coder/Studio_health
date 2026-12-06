import 'server-only';
import { unstable_cache } from 'next/cache';
import { DEFAULT_DISCOUNT_LIMITS, DEFAULT_PROFILE, type HospitalProfile } from '@/lib/branding';
import type { Responsibilities } from '@/config/responsibilities';
import type { PageAccess } from '@/config/permissions';

export const HOSPITAL_PROFILE_TAG = 'hospital-profile';

// The hospital's branding for server-rendered parts (page title, icons, manifest, colours).
// Cached on the server for a day, and cleared straight away when the Super Admin saves the
// profile (see /api/hospital-profile), so page loads don't each query the database.
export const getHospitalProfile = unstable_cache(loadHospitalProfile, [HOSPITAL_PROFILE_TAG], {
  revalidate: 86400,
  tags: [HOSPITAL_PROFILE_TAG],
});

async function loadHospitalProfile(): Promise<HospitalProfile> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return DEFAULT_PROFILE;
  try {
    const response = await fetch(`${url}/rest/v1/hospital_profile?id=eq.1&select=*`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      cache: 'no-store', // cached by unstable_cache above
    });
    if (!response.ok) return DEFAULT_PROFILE; // e.g. the migration hasn't been run yet
    const [row] = (await response.json()) as Array<Record<string, string | null> & { disabled_modules?: string[] | null; responsibilities?: Responsibilities | null; page_access?: PageAccess | null; discount_limit_amount?: number | string | null; discount_limit_percent?: number | string | null }>;
    if (!row) return DEFAULT_PROFILE;
    return {
      name: row.name || DEFAULT_PROFILE.name,
      shortName: row.short_name,
      tagline: row.tagline,
      address: row.address,
      phone: row.phone,
      email: row.email,
      website: row.website,
      registrationNumber: row.registration_number,
      brandColor: row.brand_color || DEFAULT_PROFILE.brandColor,
      logoFolder: row.logo_folder,
      configuredAt: row.configured_at,
      disabledModules: row.disabled_modules ?? [],
      responsibilities: row.responsibilities ?? {},
      pageAccess: row.page_access ?? {},
      discountLimitAmount: row.discount_limit_amount != null ? Number(row.discount_limit_amount) : DEFAULT_DISCOUNT_LIMITS.amount,
      discountLimitPercent: row.discount_limit_percent != null ? Number(row.discount_limit_percent) : DEFAULT_DISCOUNT_LIMITS.percent,
    };
  } catch {
    return DEFAULT_PROFILE;
  }
}
