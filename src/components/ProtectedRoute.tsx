import { ReactNode, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { PageLoading } from '@/components/PageLoading';

interface ProtectedRouteProps {
  children: ReactNode;
  requireAdmin?: boolean;
  /** Admin or instructor (e.g. /admin, where the tabs are then filtered per role). */
  requireCourseManager?: boolean;
}

export function ProtectedRoute({ children, requireAdmin = false, requireCourseManager = false }: ProtectedRouteProps) {
  const { user, loading, isAdmin, canManageCourses, signedOutByChoice } = useAuth();
  const [hadUser, setHadUser] = useState(false);
  if (user && !hadUser) setHadUser(true);

  if (loading) {
    return <PageLoading />;
  }

  if (!user) {
    // Signing out on this page ⇒ the start page. An expired session, or a protected address opened
    // without being signed in ⇒ the login page.
    return <Navigate to={hadUser && signedOutByChoice ? '/' : '/login'} replace />;
  }

  if ((requireAdmin && !isAdmin) || (requireCourseManager && !canManageCourses)) {
    return <Navigate to="/app" replace />;
  }

  return <>{children}</>;
}
