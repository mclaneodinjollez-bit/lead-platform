import React, { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import Layout from './components/Layout';

// Route-level code splitting: the public landing page only downloads the
// landing chunk, and each studio loads on first visit.
const Login = lazy(() => import('./pages/Login'));
const Register = lazy(() => import('./pages/Register'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const AcceptInvite = lazy(() => import('./pages/AcceptInvite'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Leads = lazy(() => import('./pages/Leads'));
const LeadDetail = lazy(() => import('./pages/LeadDetail'));
const Conversations = lazy(() => import('./pages/Conversations'));
const ConversationDetail = lazy(() => import('./pages/ConversationDetail'));
const Requirements = lazy(() => import('./pages/Requirements'));
const Settings = lazy(() => import('./pages/Settings'));
const Documents = lazy(() => import('./pages/Documents'));
const FollowUps = lazy(() => import('./pages/FollowUps'));
const Team = lazy(() => import('./pages/Team'));
const Assistant = lazy(() => import('./pages/Assistant'));
const Knowledge = lazy(() => import('./pages/Knowledge'));
const Subscription = lazy(() => import('./pages/Subscription'));
const Landing = lazy(() => import('./pages/Landing'));
const Privacy = lazy(() => import('./pages/Privacy'));
const Terms = lazy(() => import('./pages/Terms'));
const NotFound = lazy(() => import('./pages/NotFound'));
const AuditLogs = lazy(() => import('./pages/AuditLogs'));
const AIEmployees = lazy(() => import('./pages/AIEmployees'));
const Automations = lazy(() => import('./pages/Automations'));
const ModelCentre = lazy(() => import('./pages/ModelCentre'));
const Marketplace = lazy(() => import('./pages/Marketplace'));
const AILab = lazy(() => import('./pages/AILab'));
const HealthCentre = lazy(() => import('./pages/HealthCentre'));

function PageLoader({ fullscreen = false }: { fullscreen?: boolean }) {
  return (
    <div
      className={
        fullscreen
          ? 'flex min-h-dvh items-center justify-center bg-background px-4 text-sm text-muted-foreground'
          : 'flex min-h-[40vh] items-center justify-center px-4 text-sm text-muted-foreground'
      }
    >
      Loading...
    </div>
  );
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <PageLoader fullscreen />;
  if (!user) {
    // Logged-out visitors landing on "/" see the public home page.
    if (window.location.pathname === '/') return <Landing />;
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

function AppRoutes() {
  const { user } = useAuth();
  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <Login />} />
      <Route path="/register" element={user ? <Navigate to="/" replace /> : <Register />} />
      <Route path="/forgot-password" element={user ? <Navigate to="/" replace /> : <ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/accept-invite" element={user ? <Navigate to="/" replace /> : <AcceptInvite />} />
      <Route path="/privacy" element={<Privacy />} />
      <Route path="/terms" element={<Terms />} />
      <Route path="/" element={<ProtectedRoute><Layout /></ProtectedRoute>}>
        <Route index element={<Dashboard />} />
        <Route path="leads" element={<Leads />} />
        <Route path="leads/:id" element={<LeadDetail />} />
        <Route path="conversations" element={<Conversations />} />
        <Route path="conversations/:id" element={<ConversationDetail />} />
        <Route path="requirements" element={<Requirements />} />
        <Route path="assistant" element={<Assistant />} />
        <Route path="ai-employees" element={<AIEmployees />} />
        <Route path="automations" element={<Automations />} />
        <Route path="model-centre" element={<ModelCentre />} />
        <Route path="marketplace" element={<Marketplace />} />
        <Route path="ai-lab" element={<AILab />} />
        <Route path="health" element={<HealthCentre />} />
        <Route path="knowledge" element={<Knowledge />} />
        <Route path="subscription" element={<Subscription />} />
        <Route path="documents" element={<Documents />} />
        <Route path="followups" element={<FollowUps />} />
        <Route path="team" element={<Team />} />
        <Route path="settings" element={<Settings />} />
        <Route path="audit" element={<AuditLogs />} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Suspense fallback={<PageLoader fullscreen />}>
          <AppRoutes />
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  );
}
