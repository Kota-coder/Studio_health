"use client";

import type { StaffMember } from '@/types/staff';
import React, { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/hooks/use-toast';
import { getSupabase } from '@/lib/supabase/client';
import { useLanguage } from '@/components/language-provider';
import { isLang } from '@/lib/i18n';

interface AuthContextType {
  currentUser: StaffMember | null;
  login: (email: string, password: string) => Promise<boolean>;
  logout: () => Promise<void>;
  reloadUser: () => Promise<void>; // after the person changes their own details
  isLoading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Who was signed in on this device, so the quick visit screen can still open with no internet
// (it only decides what the screen shows; the database checks the login on every send).
// Name, role and language only. Cleared on logout.
const STAFF_CACHE = 'seva.staff';
const rememberStaff = (authUserId: string, staff: StaffMember) => {
  try { localStorage.setItem(STAFF_CACHE, JSON.stringify({ authUserId, staff })); } catch { /* storage blocked */ }
};
const rememberedStaff = (authUserId?: string): StaffMember | null => {
  try {
    const saved = JSON.parse(localStorage.getItem(STAFF_CACHE) ?? 'null') as { authUserId: string; staff: StaffMember } | null;
    return saved && (!authUserId || saved.authUserId === authUserId) ? saved.staff : null;
  } catch { return null; }
};
const forgetStaff = () => { try { localStorage.removeItem(STAFF_CACHE); } catch { /* storage blocked */ } };

// Looks up the active staff record linked to the signed-in Supabase user.
async function loadStaffForUser(authUserId: string): Promise<StaffMember | null> {
  let result;
  try {
    result = await getSupabase()
    .from('staff')
    .select('id, name, phone_number, email, role, hire_date, preferred_language')
    .eq('auth_user_id', authUserId)
    .eq('active', true)
    .maybeSingle();
  } catch (e) {
    result = { data: null, error: e as Error };
  }
  const { data, error } = result;
  if (error) {
    console.error('Could not load staff profile', error);
    // A dropped connection is not a sign-out: carry on as the person who was signed in here.
    return /failed to fetch|network|load failed|fetch failed/i.test(error.message ?? '') ? rememberedStaff(authUserId) : null;
  }
  if (!data) return null;
  const staff: StaffMember = {
    id: data.id,
    name: data.name,
    phoneNumber: data.phone_number,
    email: data.email,
    role: data.role,
    hireDate: data.hire_date,
    preferredLanguage: isLang(data.preferred_language) ? data.preferred_language : 'en',
  };
  rememberStaff(authUserId, staff);
  return staff;
}

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [currentUser, setCurrentUser] = useState<StaffMember | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const loadedFor = useRef<string | null>(null); // auth user whose staff record is loaded
  const router = useRouter();
  const { toast } = useToast();
  const { lang, setLang } = useLanguage();
  const langRef = useRef(lang);
  langRef.current = lang;

  useEffect(() => {
    const supabase = getSupabase();
    let cancelled = false;

    const syncSession = async (authUserId: string | undefined) => {
      // Supabase repeats SIGNED_IN (e.g. when the tab regains focus); keep the loaded record so
      // pages don't reload their data.
      if (authUserId && authUserId === loadedFor.current) return;
      loadedFor.current = authUserId ?? null;
      const staffMember = authUserId ? await loadStaffForUser(authUserId) : null;
      if (!staffMember) loadedFor.current = null;
      if (!cancelled) {
        // Their language follows them to any device.
        if (staffMember?.preferredLanguage && staffMember.preferredLanguage !== langRef.current) {
          setLang(staffMember.preferredLanguage, { save: false });
        }
        setCurrentUser(staffMember);
        setIsLoading(false);
      }
    };

    // The session stored in the browser is enough here: the server checks the login on every
    // page (middleware) and the database's security rules check it on every query.
    supabase.auth.getSession().then(({ data: { session } }) => {
      // No internet and the saved login can't be renewed: carry on as the person who was signed in
      // on this device, so the quick visit screen still opens. Sending visits needs a real login.
      const offlineUser = !navigator.onLine ? rememberedStaff(session?.user.id) : null;
      if (offlineUser) { setCurrentUser(offlineUser); setIsLoading(false); return; }
      return syncSession(session?.user.id);
    });
    // Back online: replace the remembered person with the real record.
    const backOnline = () => {
      if (loadedFor.current) return;
      supabase.auth.getSession().then(({ data: { session } }) => { if (session) void syncSession(session.user.id); });
    };
    window.addEventListener('online', backOnline);

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        forgetStaff();
        loadedFor.current = null;
        setCurrentUser(null);
      } else if (event === 'SIGNED_IN' || event === 'USER_UPDATED') {
        // Defer: Supabase recommends not awaiting other calls inside this callback.
        setTimeout(() => syncSession(session?.user.id), 0);
      }
    });

    return () => {
      cancelled = true;
      window.removeEventListener('online', backOnline);
      subscription.unsubscribe();
    };
  }, []);

  const login = useCallback(async (email: string, password: string): Promise<boolean> => {
    setIsLoading(true);
    const supabase = getSupabase();
    const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error || !data.user) {
      toast({ title: "Login Failed", description: "Incorrect email or password.", variant: "destructive" });
      setIsLoading(false);
      return false;
    }

    const staffMember = await loadStaffForUser(data.user.id);
    if (!staffMember) {
      await supabase.auth.signOut();
      toast({ title: "Access Denied", description: "This account is not linked to an active staff member.", variant: "destructive" });
      setIsLoading(false);
      return false;
    }

    loadedFor.current = data.user.id;
    // A language chosen on the login page becomes their preference.
    if (staffMember.preferredLanguage !== langRef.current) {
      await supabase.rpc('set_my_language', { lang: langRef.current });
    }
    setCurrentUser(staffMember);
    setIsLoading(false);
    toast({ title: "Login Successful", description: `Welcome, ${staffMember.name}!` });
    // Full page load: pages prefetched while signed out (e.g. the header's dashboard
    // link) were cached as redirects to /login, and a client-side push would reuse them.
    window.location.assign('/dashboard');
    return true;
  }, [router, toast]);

  const logout = useCallback(async () => {
    await getSupabase().auth.signOut();
    forgetStaff();
    setCurrentUser(null);
    // Full page load so no signed-in page stays in the client-side cache.
    window.location.assign('/login');
    toast({ title: "Logged Out", description: "You have been successfully logged out." });
  }, [router, toast]);

  const reloadUser = useCallback(async () => {
    if (!loadedFor.current) return;
    const fresh = await loadStaffForUser(loadedFor.current);
    if (fresh) setCurrentUser(fresh);
  }, []);

  return (
    <AuthContext.Provider value={{ currentUser, login, logout, reloadUser, isLoading }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

// The signed-in staff member, for pages inside <PageGuard> (which only renders them once
// someone is signed in and allowed to open the page).
export const useStaff = (): StaffMember => {
  const { currentUser } = useAuth();
  if (!currentUser) throw new Error('useStaff is only for pages behind PageGuard');
  return currentUser;
};
