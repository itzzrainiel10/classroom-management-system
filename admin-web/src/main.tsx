import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';

import { startTableLabels } from './components/table-labels';
import { Toaster } from './components/toast';
import { Loading } from './components/ui';
import { AdminLayout } from './layouts/AdminLayout';
import ActivityLog from './pages/Activity';
import { ResetPassword, SignIn } from './pages/Auth';
import Classes from './pages/Classes';
import Instructors from './pages/Instructors';
import Overview from './pages/Overview';
import Reports from './pages/Reports';
import Schedules from './pages/Schedules';
import Sections from './pages/Sections';
import Approvals from './pages/Approvals';
import Verification from './pages/Verification';
import Semesters from './pages/Semesters';
import SubjectsRooms from './pages/SubjectsRooms';
import Users from './pages/Users';
import { AuthProvider, useAuth } from './services/auth';
import { initPrefs } from './services/prefs';
import './styles.css';

initPrefs();

/**
 * ADMIN WEB APP (http://localhost:5173). Administrators only.
 * The route guard is a convenience: the database checks the admin role on every request
 * (row-level security + admin-only functions), so typing a URL never grants access.
 */
function RequireAdmin({ children }: { children: ReactNode }) {
  const { status, isAdmin } = useAuth();
  if (status === 'loading') return <Loading />;
  if (status !== 'signed-in' || !isAdmin) return <Navigate to="/admin/login" replace />;
  return children;
}

/** Old addresses (bookmarks, the Google sign-in return URL /overview) forward to /admin/… */
const LEGACY: Record<string, string> = { overview: 'dashboard', verification: 'instructor-verification', 'sign-in': 'login', settings: 'semesters' };
function LegacyRedirect() {
  const { pathname, search } = useLocation();
  const [, first, ...rest] = pathname.split('/');
  return <Navigate to={`/admin/${[LEGACY[first] ?? first, ...rest].join('/')}${search}`} replace />;
}

startTableLabels();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <Toaster />
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Navigate to="/admin/dashboard" replace />} />
          <Route path="/admin" element={<Navigate to="/admin/dashboard" replace />} />
          <Route path="/admin/login" element={<SignIn />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route
            element={
              <RequireAdmin>
                <AdminLayout />
              </RequireAdmin>
            }>
            <Route path="/admin/dashboard" element={<Overview />} />
            <Route path="/admin/users" element={<Users />} />
            <Route path="/admin/users/:id" element={<Users />} />
            <Route path="/admin/students" element={<Users only="student" />} />
            <Route path="/admin/instructor-verification" element={<Approvals />} />
            <Route path="/admin/instructors" element={<Instructors />} />
            <Route path="/admin/subjects" element={<SubjectsRooms />} />
            <Route path="/admin/sections" element={<Sections />} />
            <Route path="/admin/renewals" element={<Approvals />} />
            <Route path="/admin/instructor-records" element={<Verification />} />
            <Route path="/admin/rooms" element={<SubjectsRooms />} />
            <Route path="/admin/schedules" element={<Schedules />} />
            <Route path="/admin/classes" element={<Classes />} />
            <Route path="/admin/reports" element={<Reports />} />
            <Route path="/admin/activity" element={<ActivityLog />} />
            <Route path="/admin/semesters" element={<Semesters />} />
            <Route path="/admin/settings" element={<Navigate to="/admin/semesters" replace />} />
          </Route>
          {['overview', 'sign-in', 'users/*', 'verification', 'instructors', 'subjects', 'sections', 'schedules', 'classes', 'reports', 'activity', 'settings'].map((p) => (
            <Route key={p} path={`/${p}`} element={<LegacyRedirect />} />
          ))}
          <Route path="*" element={<Navigate to="/admin/dashboard" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  </StrictMode>,
);
