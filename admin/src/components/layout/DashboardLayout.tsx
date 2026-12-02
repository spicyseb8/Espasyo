import { useLocation, useNavigate } from "react-router-dom";
import { Separator } from "@/components/ui/separator";
import TopBar from "@/components/layout/TopBar";
import Navigation from "@/components/layout/Navigation";
import {
  getAdminPagePath,
  type AdminPage,
} from "@/lib/adminPageRoutes";

interface DashboardLayoutProps {
  children: (selectedPage: string) => React.ReactNode;
}

export default function DashboardLayout({ children }: DashboardLayoutProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const requestedTab = new URLSearchParams(location.search).get("tab");
  const tabs = ["dashboard", "customers", "employees", "furniture", "floors", "walls", "projects"];
  const selectedPage = tabs.includes(requestedTab || "") ? requestedTab as string : "dashboard";

  const handlePageChange = (page: AdminPage) => {
    navigate(getAdminPagePath(page));
  };

  return (
    <div className="min-h-screen w-full bg-background text-foreground">
      <div className="sticky top-0 z-50 bg-background">
        <TopBar />
        <Separator />
        <Navigation selectedPage={selectedPage} onPageChange={handlePageChange} />
        <Separator />
      </div>

      <main className="px-6 py-6">
        {children(selectedPage)}
      </main>
    </div>
  );
}
