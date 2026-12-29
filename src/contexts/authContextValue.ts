import { createContext } from 'react';
import type { User, Session } from '@supabase/supabase-js';

export interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  isAdmin: boolean;
  /** Active instructor role (profiles.is_instructor). Admin may have false here. */
  isInstructor: boolean;
  /** May open /admin and manage courses: admin or instructor. RLS decides which courses. */
  canManageCourses: boolean;
  signOut: () => Promise<void>;
  /** The visitor chose to sign out here (not an expired session or another tab). */
  signedOutByChoice: boolean;
}

export const AuthContext = createContext<AuthContextType>({
  user: null,
  session: null,
  loading: true,
  isAdmin: false,
  isInstructor: false,
  canManageCourses: false,
  signOut: async () => {},
  signedOutByChoice: false,
});
