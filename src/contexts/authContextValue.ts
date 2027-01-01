import { createContext } from 'react';
import type { User, Session } from '@supabase/supabase-js';

export interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  isAdmin: boolean;
  /** Active instructor role (profiles.is_instructor). Admin may have false here. */
  isInstructor: boolean;
  /** The account has an authenticator and this session still lacks the code. Until then there are no roles. */
  codeNeeded: boolean;
  /** The role requires an authenticator that has not been set up. Until then there are no roles. */
  setupNeeded: boolean;
  twoStepRequired: boolean;
  /** Two-step login can be offered to this person. */
  twoStepAvailable: boolean;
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
  codeNeeded: false,
  setupNeeded: false,
  twoStepRequired: false,
  twoStepAvailable: false,
  canManageCourses: false,
  signOut: async () => {},
  signedOutByChoice: false,
});
