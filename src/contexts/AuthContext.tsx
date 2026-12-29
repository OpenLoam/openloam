import { useEffect, useState, ReactNode } from 'react';
import { User, Session } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { AuthContext } from '@/contexts/authContextValue';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isInstructor, setIsInstructor] = useState(false);
  const [signedOutByChoice, setSignedOutByChoice] = useState(false);

  // The roles are read in the same call. Permission is enforced by RLS; the flags only control the UI.
  const fetchAdmin = async (userId: string) => {
    const { data } = await supabase
      .from('profiles')
      .select('is_admin, is_instructor')
      .eq('id', userId)
      .single();
    setIsAdmin(data?.is_admin ?? false);
    setIsInstructor(data?.is_instructor ?? false);
    setLoading(false);
  };

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setUser(session?.user ?? null);
      if (session?.user) {
        fetchAdmin(session.user.id); // setLoading(false) happens inside fetchAdmin
      } else {
        setLoading(false);
      }
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN') setSignedOutByChoice(false);
      setSession(session);
      setUser(session?.user ?? null);
      if (session?.user) {
        fetchAdmin(session.user.id); // setLoading(false) happens inside fetchAdmin
      } else {
        setIsAdmin(false);
        setIsInstructor(false);
        setLoading(false);
      }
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
    <AuthContext.Provider value={{ user, session, loading, isAdmin, isInstructor, canManageCourses: isAdmin || isInstructor, signOut, signedOutByChoice }}>
      {children}
    </AuthContext.Provider>
  );
}
