import { ContentIsland } from "@nocoo/basalt";
import { AppHeader, AppHeaderMenuButton, ProjectLinks } from "@nocoo/basalt/components/app-header";
import { AppMain, AppShell as BasaltShell, AppSkipLink } from "@nocoo/basalt/components/app-shell";
import { SidebarDrawer, SidebarProvider } from "@nocoo/basalt/components/sidebar";
import { ThemeToggle } from "@nocoo/basalt/components/theme-toggle";
import { useEffect, useId, useRef } from "react";
import { Outlet, useLocation } from "react-router";

import { EnvironmentSwitch } from "@/components/layout/environment-switch";
import { MobileNavProvider, useMobileNav } from "@/components/layout/mobile-nav-context";
import { Sidebar } from "@/components/layout/sidebar";

const LABELS: Record<string, string> = {
  snapshots: "Snapshots",
  devices: "Machines",
  compare: "Compare",
  settings: "Settings",
  cli: "CLI",
  connect: "Connect",
};

function buildAncestorBreadcrumbs(pathname: string): { href?: string; label: string }[] {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length === 0) {
    return [];
  }
  return [
    { href: "/", label: "Home" },
    ...segments
      .slice(0, -1)
      .filter((part) => part !== "cli")
      .map((part, index) => ({
        ...(part === "devices"
          ? { href: "/" }
          : { href: `/${segments.slice(0, index + 1).join("/")}` }),
        label: LABELS[part] ?? part,
      })),
  ];
}

function AppShellInner() {
  const { mobileOpen, setMobileOpen } = useMobileNav();
  const { pathname } = useLocation();
  const menuButton = useRef<HTMLButtonElement>(null);
  const mobileSheetId = useId();

  useEffect(() => {
    void pathname;
    setMobileOpen(false);
  }, [pathname, setMobileOpen]);

  const segments = pathname.split("/").filter(Boolean);
  const title = segments.length
    ? (LABELS[segments.at(-1) ?? ""] ?? segments.at(-1)?.slice(0, 32) ?? "Home")
    : "Home";
  const ancestorBreadcrumbs = buildAncestorBreadcrumbs(pathname);
  const breadcrumbs = ancestorBreadcrumbs.length > 0 ? ancestorBreadcrumbs : undefined;

  return (
    <BasaltShell className="relative">
      <AppSkipLink href="#main-content">Skip to main content</AppSkipLink>
      <div className="hidden md:flex">
        <SidebarProvider storageKey="otter:sidebar-collapsed">
          <Sidebar ariaLabel="Main navigation" />
        </SidebarProvider>
      </div>
      <SidebarDrawer
        id={mobileSheetId}
        open={mobileOpen}
        onOpenChange={setMobileOpen}
        returnFocusRef={menuButton}
        title="Navigation"
        description="Navigate your configuration workspace."
      >
        <Sidebar
          ariaLabel="Navigation"
          variant="mobile"
          onNavigate={() => setMobileOpen(false)}
          onDismiss={() => setMobileOpen(false)}
        />
      </SidebarDrawer>
      <AppMain>
        <AppHeader
          data-testid="app-header"
          leading={
            <AppHeaderMenuButton
              ref={menuButton}
              className="md:hidden"
              label="Open navigation"
              aria-expanded={mobileOpen}
              aria-haspopup="dialog"
              aria-controls={mobileSheetId}
              onClick={() => setMobileOpen(true)}
            />
          }
          title={title}
          titleAs="span"
          {...(breadcrumbs ? { breadcrumbs, breadcrumbsLabel: "Breadcrumb" } : {})}
          actions={
            <>
              <EnvironmentSwitch />
              <ProjectLinks github="nocoo/otter" hexly="otter" name="Otter" />
              <ThemeToggle aria-label="Toggle theme" />
            </>
          }
        />
        <ContentIsland className="relative text-basalt-base">
          <Outlet />
        </ContentIsland>
      </AppMain>
    </BasaltShell>
  );
}

export function AppShell() {
  return (
    <MobileNavProvider>
      <AppShellInner />
    </MobileNavProvider>
  );
}
