import { useCallback, useEffect, useState, type ReactElement } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import type { ShellCounts } from "./components/AppShell";
import { api } from "./lib/api";
import { AuthProvider, useAuth } from "./lib/auth";
import { AuthPage } from "./pages/AuthPage";
import { ConsolePage } from "./pages/ConsolePage";
import { DocsPage } from "./pages/DocsPage";
import { HistoryPage } from "./pages/HistoryPage";
import { IntegrationsPage } from "./pages/IntegrationsPage";
import { PoliciesPage } from "./pages/PoliciesPage";
import { RequestsPage } from "./pages/RequestsPage";
import { SigningKeysPage } from "./pages/SigningKeysPage";

function RequireAuth({ children }: { children: ReactElement }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[var(--uv-canvas)] text-[0.8125rem] text-[var(--uv-muted)]">
        Loading workspace...
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return children;
}

function PublicAuthOnly({ children }: { children: ReactElement }) {
  const { user, loading } = useAuth();
  if (!loading && user) {
    return <Navigate to="/" replace />;
  }
  return children;
}

function AppRoutes() {
  const { user, loading } = useAuth();
  const [counts, setCounts] = useState<ShellCounts>({
    openActionsCount: 0,
    policyCount: 15,
    keyVersion: "v1",
  });

  const refreshCounts = useCallback(async () => {
    const [jobsRes, policiesRes, keysRes] = await Promise.allSettled([
      api.listJobs(),
      api.listPolicies(),
      api.getSigningKeys(),
    ]);

    setCounts((prev) => ({
      openActionsCount:
        jobsRes.status === "fulfilled"
          ? jobsRes.value.summary.needsApproval + jobsRes.value.summary.quarantined
          : prev.openActionsCount,
      policyCount:
        policiesRes.status === "fulfilled"
          ? policiesRes.value.counts.total
          : prev.policyCount,
      keyVersion:
        keysRes.status === "fulfilled"
          ? keysRes.value.active.version
          : prev.keyVersion,
    }));
  }, []);

  useEffect(() => {
    if (!loading && user) {
      void refreshCounts();
    }
  }, [loading, user, refreshCounts]);

  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/"
          element={
            <RequireAuth>
              <RequestsPage counts={counts} onRefreshCounts={refreshCounts} />
            </RequireAuth>
          }
        />
        <Route
          path="/requests/:id"
          element={
            <RequireAuth>
              <RequestsPage counts={counts} onRefreshCounts={refreshCounts} />
            </RequireAuth>
          }
        />
        <Route
          path="/history"
          element={
            <RequireAuth>
              <HistoryPage counts={counts} onRefreshCounts={refreshCounts} />
            </RequireAuth>
          }
        />
        <Route
          path="/integrations"
          element={
            <RequireAuth>
              <IntegrationsPage counts={counts} onRefreshCounts={refreshCounts} />
            </RequireAuth>
          }
        />
        <Route
          path="/governance/policies"
          element={
            <RequireAuth>
              <PoliciesPage counts={counts} onRefreshCounts={refreshCounts} />
            </RequireAuth>
          }
        />
        <Route
          path="/governance/keys"
          element={
            <RequireAuth>
              <SigningKeysPage counts={counts} onRefreshCounts={refreshCounts} />
            </RequireAuth>
          }
        />
        <Route
          path="/developers/console"
          element={
            <RequireAuth>
              <ConsolePage counts={counts} onRefreshCounts={refreshCounts} />
            </RequireAuth>
          }
        />
        <Route
          path="/docs"
          element={
            <RequireAuth>
              <DocsPage counts={counts} onRefreshCounts={refreshCounts} />
            </RequireAuth>
          }
        />
        <Route
          path="/docs/:section"
          element={
            <RequireAuth>
              <DocsPage counts={counts} onRefreshCounts={refreshCounts} />
            </RequireAuth>
          }
        />
        <Route
          path="/login"
          element={
            <PublicAuthOnly>
              <AuthPage mode="login" />
            </PublicAuthOnly>
          }
        />
        <Route
          path="/signup"
          element={
            <PublicAuthOnly>
              <AuthPage mode="signup" />
            </PublicAuthOnly>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export function App() {
  return (
    <AuthProvider>
      <AppRoutes />
    </AuthProvider>
  );
}

export default App;
