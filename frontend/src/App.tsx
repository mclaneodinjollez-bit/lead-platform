import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import Login from './pages/Login';
import Register from './pages/Register';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import AcceptInvite from './pages/AcceptInvite';
import Dashboard from './pages/Dashboard';
import Leads from './pages/Leads';
import LeadDetail from './pages/LeadDetail';
import Conversations from './pages/Conversations';
import ConversationDetail from './pages/ConversationDetail';
import Requirements from './pages/Requirements';
import Settings from './pages/Settings';
import Documents from './pages/Documents';
import FollowUps from './pages/FollowUps';
import Team from './pages/Team';
import Assistant from './pages/Assistant';
import Knowledge from './pages/Knowledge';
import Subscription from './pages/Subscription';
import Landing from './pages/Landing';
import Privacy from './pages/Privacy';
import Terms from './pages/Terms';
import NotFound from './pages/NotFound';
import AuditLogs from './pages/AuditLogs';
import AIEmployees from './pages/AIEmployees';
import Automations from './pages/Automations';
import ModelCentre from './pages/ModelCentre';
import Marketplace from './pages/Marketplace';
import AILab from './pages/AILab';
import HealthCentre from './pages/HealthCentre';
import Layout from './components/Layout';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background px-4 text-sm text-muted-foreground">
        Loading...
      </div>
    );
  }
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
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  );
}
