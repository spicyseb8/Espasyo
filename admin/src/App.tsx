import { Navigate, Outlet, Route, Routes } from "react-router-dom";

import AccountSettings from "@/components/pages/AccountSettings/AccountSettings";
import AdminAccountSettings from "@/components/pages/AdminAccountSettings";
import AssetLibrary from "@/components/pages/AssetLibrary/AssetLibrary";
import ModelSizeChecker from "@/components/pages/loader";
import ProjectManagement from "@/components/pages/ProjectManagement/ProjectManagement";
import AdminProjectLoader from "@/components/project-loader/AdminProjectLoader";
import AdminStructuralEditor from "@/components/project-editor/AdminStructuralEditor";
import DashboardLayout from "@/components/layout/DashboardLayout";
import Login from "@/components/auth/Login";
import UserTable from "@/components/pages/UserTable/UserTable";
import Home from "@/components/pages/Home";
import RecentActivitiesPage from "@/components/pages/RecentActivitiesPage";
import { useAuth } from "@/context/AuthContext";
import AssetStartupGate from "@/engine/AssetStartupGate";

function RequireAdmin() {
  const { user, role, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        Checking access...
      </div>
    );
  }

  if (!user || !role) {
    return <Navigate to="/login" replace />;
  }

  return <Outlet />;
}

function App() {
  return (
    <AssetStartupGate>
      <Routes>
        <Route path="/login" element={<Login />} />

        <Route element={<RequireAdmin />}>
          <Route path="/glb-rescaler" element={<ModelSizeChecker />} />
          <Route
            path="/projects/draft/:draftId"
            element={<AdminStructuralEditor />}
          />
          <Route
            path="/projects/edit/:projectId"
            element={<AdminStructuralEditor />}
          />
          <Route
            path="/projects/view/:projectId"
            element={<AdminProjectLoader />}
          />
          <Route
            path="/users/:id"
            element={
              <DashboardLayout>
                {() => <AccountSettings type="user" />}
              </DashboardLayout>
            }
          />
          <Route
            path="/employees/:id"
            element={
              <DashboardLayout>
                {() => <AccountSettings type="employee" />}
              </DashboardLayout>
            }
          />
          <Route
            path="/account-settings"
            element={
              <DashboardLayout>
                {() => <AdminAccountSettings />}
              </DashboardLayout>
            }
          />
          <Route
            path="/activities"
            element={
              <DashboardLayout>
                {() => <RecentActivitiesPage />}
              </DashboardLayout>
            }
          />
          <Route
            path="/"
            element={
              <DashboardLayout>
                {(selectedPage) => {
                  if (selectedPage === "customers") {
                    return <UserTable type="customers" />;
                  }

                  if (selectedPage === "employees") {
                    return <UserTable type="employees" />;
                  }

                  if (selectedPage === "furniture") {
                    return <AssetLibrary type="furniture" />;
                  }

                  if (selectedPage === "floors") {
                    return <AssetLibrary type="floor" />;
                  }

                  if (selectedPage === "walls") {
                    return <AssetLibrary type="wall" />;
                  }

                  if (selectedPage === "projects") {
                    return <ProjectManagement />;
                  }

                  return <Home />;
                }}
              </DashboardLayout>
            }
          />
        </Route>

        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    </AssetStartupGate>
  );
}

export default App;
