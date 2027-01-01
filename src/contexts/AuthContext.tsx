import { useEffect, useRef, useState, ReactNode } from 'react';
import { User, Session } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { AuthContext } from '@/contexts/authContextValue';
import { NO_ACCESS, fetchAccess, type Access } from '@/lib/access';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [access, setAccess] = useState<Access>(NO_ACCESS);
  const [signedOutByChoice, setSignedOutByChoice] = useState(false);
  const accessFor = useRef<string | null>(null);
  const latest = useRef(0);

  useEffect(() => {
    // Permission is enforced by RLS; the flags only control the UI. Only the latest answer counts: one from
    // before the login code may arrive after the one from after it.
    const follow = (session: Session | null) => {
      setSession(session);
      setUser(session?.user ?? null);
      const request = ++latest.current;
      if (!session?.user) {
        accessFor.current = null;
        setAccess(NO_ACCESS);
        setLoading(false);
        return;
      }
      const { id } = session.user;
      // Somebody else than before: nothing protected is shown until it is known what they may see.
      if (accessFor.current !== id) setLoading(true);
      fetchAccess(id).catch(() => NO_ACCESS).then((next) => {
        if (request !== latest.current) return;
        accessFor.current = id;
        setAccess(next);
        setLoading(false);
      });
    };

    supabase.auth.getSession().then(({ data: { session } }) => follow(session));

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN') setSignedOutByChoice(false);
      follow(session);
    });

    return () => subscription.unsubscribe();
  }, []);

  const signOut = async () => {
    // Set first: the protected page is told about the missing user before signOut() is done.
    setSignedOutByChoice(true);
    const { error } = await supabase.auth.signOut();
    if (error) setSignedOutByChoice(false); // the session may still be there
  };

  return (
    <AuthContext.Provider value={{ user, session, loading, ...access, canManageCourses: access.isAdmin || access.isInstructor, signOut, signedOutByChoice }}>
      {children}
    </AuthContext.Provider>
  );
}
