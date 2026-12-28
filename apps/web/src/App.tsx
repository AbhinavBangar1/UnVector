import { useCallback, useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import type { ShellCounts } from "./components/AppShell";
import { api } from "./lib/api";
import { AuthProvider } from "./lib/auth";
import { AuthPage } from "./pages/AuthPage";
import { ConsolePage } from "./pages/ConsolePage";
import { DocsPage } from "./pages/DocsPage";
import { HistoryPage } from "./pages/HistoryPage";
import { IntegrationsPage } from "./pages/IntegrationsPage";
import { PoliciesPage } from "./pages/PoliciesPage";
import { RequestsPage } from "./pages/RequestsPage";
import { SigningKeysPage } from "./pages/SigningKeysPage";

export function App() {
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
    void refreshCounts();
  }, [refreshCounts]);

  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
        <Route
          path="/"
          element={
            <RequestsPage counts={counts} onRefreshCounts={refreshCounts} />
          }
        />
        <Route
          path="/requests/:id"
          element={
            <RequestsPage counts={counts} onRefreshCounts={refreshCounts} />
          }
        />
        <Route
          path="/history"
          element={
            <HistoryPage counts={counts} onRefreshCounts={refreshCounts} />
          }
        />
        <Route
          path="/integrations"
          element={
            <IntegrationsPage counts={counts} onRefreshCounts={refreshCounts} />
          }
        />
        <Route
          path="/governance/policies"
          element={
            <PoliciesPage counts={counts} onRefreshCounts={refreshCounts} />
          }
        />
        <Route
          path="/governance/keys"
          element={
            <SigningKeysPage counts={counts} onRefreshCounts={refreshCounts} />
          }
        />
        <Route
          path="/developers/console"
          element={
            <ConsolePage counts={counts} onRefreshCounts={refreshCounts} />
          }
        />
        <Route
          path="/docs"
          element={
            <DocsPage counts={counts} onRefreshCounts={refreshCounts} />
          }
        />
        <Route
          path="/docs/:section"
          element={
            <DocsPage counts={counts} onRefreshCounts={refreshCounts} />
          }
        />
        <Route path="/login" element={<AuthPage mode="login" />} />
        <Route path="/signup" element={<AuthPage mode="signup" />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
