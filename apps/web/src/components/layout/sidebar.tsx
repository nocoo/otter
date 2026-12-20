import { Avatar, AvatarFallback, AvatarImage } from "@nocoo/basalt/components/avatar";
import {
  Sidebar as BasaltSidebar,
  SidebarBrand,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarItem,
  SidebarNav,
  SidebarToggle,
  SidebarUser,
} from "@nocoo/basalt/components/sidebar";
import { Archive, LayoutDashboard, type LucideIcon, Settings } from "@nocoo/basalt/icons";
import { useLocation } from "react-router";

import { useMe } from "@/hooks/use-me";
import { getDisplayName } from "@/lib/display-name";
import { APP_VERSION } from "@/lib/version";

const ACCESS_LOGOUT_URL = "/cdn-cgi/access/logout";

type NavItem = { href: string; label: string; icon: LucideIcon };

const GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "Recovery",
    items: [
      { href: "/", label: "Machines", icon: LayoutDashboard },
      { href: "/snapshots", label: "Snapshots", icon: Archive },
    ],
  },
  {
    label: "Workspace",
    items: [{ href: "/settings", label: "Settings", icon: Settings }],
  },
];

function isActive(pathname: string, href: string): boolean {
  if (href === "/") {
    return pathname === "/" || pathname.startsWith("/devices/");
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

interface SidebarProps {
  ariaLabel: string;
  variant?: "desktop" | "mobile";
  onNavigate?: () => void;
  onDismiss?: () => void;
}

function OtterSidebarBody({
  variant,
  onNavigate,
  onDismiss,
}: {
  variant?: SidebarProps["variant"];
  onNavigate?: () => void;
  onDismiss?: () => void;
}) {
  const { pathname } = useLocation();
  const { data: user } = useMe();
  const { name, initial, email, avatar } = getDisplayName(user);

  const userAvatar = (
    <Avatar>
      {avatar ? <AvatarImage src={avatar} alt={name} referrerPolicy="no-referrer" /> : null}
      <AvatarFallback>{initial}</AvatarFallback>
    </Avatar>
  );

  return (
    <>
      <SidebarHeader>
        <SidebarBrand
          logo={<img src="/logo-24.png" alt="Otter" width={24} height={24} />}
          name="Otter"
          version={`v${APP_VERSION}`}
          action={
            variant === "mobile" ? (
              <SidebarToggle
                mode="dismiss"
                dismissLabel="Close navigation"
                {...(onDismiss ? { onDismiss } : {})}
              />
            ) : (
              <SidebarToggle expandLabel="Expand sidebar" collapseLabel="Collapse sidebar" />
            )
          }
        />
      </SidebarHeader>
      <SidebarNav aria-label="Main navigation">
        {GROUPS.map((group) => (
          <SidebarGroup key={group.label} label={group.label}>
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = isActive(pathname, item.href);
              return (
                <SidebarItem
                  key={item.href}
                  href={item.href}
                  active={active}
                  icon={<Icon strokeWidth={1.5} aria-hidden="true" />}
                  label={item.label}
                  onClick={onNavigate}
                />
              );
            })}
          </SidebarGroup>
        ))}
      </SidebarNav>
      <SidebarFooter>
        <SidebarUser
          name={name}
          email={email ?? undefined}
          avatar={userAvatar}
          tooltip={name}
          signOutHref={ACCESS_LOGOUT_URL}
          signOutLabel="Sign out"
        />
      </SidebarFooter>
    </>
  );
}

export function Sidebar({ ariaLabel, variant = "desktop", onNavigate, onDismiss }: SidebarProps) {
  return (
    <BasaltSidebar aria-label={ariaLabel} resizable={false}>
      <OtterSidebarBody
        variant={variant}
        {...(onNavigate ? { onNavigate } : {})}
        {...(onDismiss ? { onDismiss } : {})}
      />
    </BasaltSidebar>
  );
}
