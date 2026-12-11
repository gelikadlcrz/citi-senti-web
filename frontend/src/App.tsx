import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router";
import { Layout } from "./components/Layout";
import { paths } from "./components/Sidebar";
import { AspectCategoriesPage } from "./pages/AspectCategoriesPage";
import { HowItWorksPage } from "./pages/HowItWorksPage";
import { AboutPage } from "./pages/AboutPage";
import { AdminAccountsPage } from "./pages/AdminAccountsPage";
import { AdminLoginPage } from "./pages/AdminLoginPage";
import { PublicInsightsPage } from "./pages/PublicInsightsPage";
import { PlaceholderPage } from "./pages/PlaceholderPage";
import { AnalyzeFeedbackPage } from "./pages/AnalyzeFeedbackPage";
import { AdminReportingLayout } from "./components/AdminReportingLayout";
import { AdminDashboardPage } from "./pages/AdminDashboardPage";
import { AdminPolicyInsightsPage } from "./pages/AdminPolicyInsightsPage";
import { AdminFeedbackQueuePage } from "./pages/AdminFeedbackQueuePage";
import { ShareFeedbackPage } from "./pages/ShareFeedbackPage";
import "./App.css";

function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* The admin login is a full-screen page, so it renders without the citizen sidebar layout. */}
        <Route path={paths.admin} element={<AdminLoginPage />} />
        <Route element={<AdminReportingLayout />}>
          <Route path="/admin" element={<Navigate replace to="/admin/dashboard" />} />
          <Route path="/admin/dashboard" element={<AdminDashboardPage />} />
          <Route path="/admin/insights" element={<AdminPolicyInsightsPage />} />
          <Route path="/admin/accounts" element={<AdminAccountsPage />} />
          <Route path="/admin/feedback" element={<AdminFeedbackQueuePage />} />
        </Route>
        <Route
          element={
            <Layout>
              <Outlet />
            </Layout>
          }
        >
          <Route
            path="/"
            element={<Navigate replace to={paths.analyze} />}
          />          
          <Route
            path="/explore"
            element={<Navigate replace to={paths.aspects} />}
          />
          <Route path={paths.aspects} element={<AspectCategoriesPage />} />
          <Route path={paths.workflow} element={<HowItWorksPage />} />
          <Route path={paths.about} element={<AboutPage />} />
          {/* Temporary route placeholders: replace these when teammates add the actual pages. */}
          <Route
            path={paths.analyze}
            element={<AnalyzeFeedbackPage />}
          />
          <Route
            path={paths.contribute}
            element={<ShareFeedbackPage />}
          />
          <Route path={paths.insights} element={<PublicInsightsPage />} />
          <Route
            path="*"
            element={<PlaceholderPage title="Page not found" />}
          />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

export default App;
