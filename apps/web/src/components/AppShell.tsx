import { useEffect, useState, type ReactNode } from "react";
import { NavLink, Link, useLocation, useNavigate } from "react-router-dom";
import {
  Blocks,
  BookOpen,
  Clock,
  KeyRound,
  LogOut,
  Menu,
  Scale,
  ShieldCheck,
  Terminal,
  X,
} from "lucide-react";
import { useAuth } from "../lib/auth";
import { TeamModal } from "./TeamModal";
import { UnVectorLogo } from "./UnVectorLogo";

export interface ShellCounts {
  openActionsCount: number;
  policyCount: number;
  keyVersion: string;
}

interface AppShellProps {
  breadcrumb: string;
  title: string;
  rightAction?: ReactNode;
  counts?: Partial<ShellCounts>;
  fullBleed?: boolean;
  children: ReactNode;
}

export function AppShell({
  breadcrumb,
  title,
  rightAction,
  counts,
  fullBleed = false,
  children,
}: AppShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [teamOpen, setTeamOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const { user, signOut } = useAuth();

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const openActionsCount = counts?.openActionsCount ?? 0;
  const policyCount = counts?.policyCount ?? 15;
  const keyVersion = counts?.keyVersion ?? "v1";

  const isRequestsActive =
    location.pathname === "/" || location.pathname.startsWith("/requests/");

  const navLinkClass = (active: boolean) =>
    [
      "group flex items-center justify-between gap-2.5 rounded-[7px] px-2.5 min-h-[40px] py-2 text-[0.875rem] transition-colors",
      active
        ? "bg-[var(--uv-nav-active)] text-[var(--uv-ink)] font-medium"
        : "text-[var(--uv-ink-soft)] hover:bg-[var(--uv-subtle)] hover:text-[var(--uv-ink)]",
    ].join(" ");

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[var(--uv-card)]">
      {/* Brand Lockup */}
      <div className="relative flex h-16 shrink-0 items-center justify-center border-b border-[var(--uv-border)] px-4">
        <Link
          to="/"
          className="inline-flex items-center justify-center rounded-[6px] focus-visible:outline-2 focus-visible:outline-offset-4"
          aria-label="UnVector Home"
        >
          <UnVectorLogo size={28} wordmarkClassName="text-[1.75rem]" />
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="absolute right-2 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] text-[var(--uv-muted)] hover:bg-[var(--uv-subtle)] hover:text-[var(--uv-ink)] lg:hidden"
          aria-label="Close navigation menu"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Primary & Governance Navigation */}
      <nav
        aria-label="Primary navigation"
        className="flex-1 space-y-6 overflow-y-auto px-3 py-4"
      >
        <div>
          <p className="mb-2 px-2.5 text-[0.6875rem] font-semibold uppercase tracking-[0.06em] text-[var(--uv-muted)]">
            Workspace
          </p>
          <ul className="space-y-1">
            <li>
              <Link to="/" className={navLinkClass(isRequestsActive)}>
                <span className="flex items-center gap-2.5">
                  <ShieldCheck className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>Requests</span>
                </span>
                {openActionsCount > 0 && (
                  <span
                    className="rounded-full border border-[#FCD34D] bg-[var(--uv-amber-tint)] px-1.5 py-0.5 font-mono text-[0.6875rem] font-medium leading-none text-[var(--uv-amber)]"
                    aria-label={`${openActionsCount} open actions`}
                  >
                    {openActionsCount}
                  </span>
                )}
              </Link>
            </li>
            <li>
              <NavLink
                to="/history"
                className={({ isActive }) => navLinkClass(isActive)}
              >
                <span className="flex items-center gap-2.5">
                  <Clock className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>History</span>
                </span>
              </NavLink>
            </li>
            <li>
              <NavLink
                to="/integrations"
                className={({ isActive }) => navLinkClass(isActive)}
              >
                <span className="flex items-center gap-2.5">
                  <Blocks className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>Integrations</span>
                </span>
              </NavLink>
            </li>
          </ul>
        </div>

        <div>
          <p className="mb-2 px-2.5 text-[0.6875rem] font-semibold uppercase tracking-[0.06em] text-[var(--uv-muted)]">
            Governance
          </p>
          <ul className="space-y-1">
            <li>
              <NavLink
                to="/governance/policies"
                className={({ isActive }) => navLinkClass(isActive)}
              >
                <span className="flex items-center gap-2.5">
                  <Scale className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>Policy Rules</span>
                </span>
                <span className="rounded-full border border-[var(--uv-border)] bg-[var(--uv-subtle)] px-1.5 py-0.5 font-mono text-[0.6875rem] font-medium leading-none text-[var(--uv-muted)]">
                  {policyCount}
                </span>
              </NavLink>
            </li>
            <li>
              <NavLink
                to="/governance/keys"
                className={({ isActive }) => navLinkClass(isActive)}
              >
                <span className="flex items-center gap-2.5">
                  <KeyRound className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>Signing Keys</span>
                </span>
                <span className="rounded-full border border-[var(--uv-border)] bg-[var(--uv-subtle)] px-1.5 py-0.5 font-mono text-[0.6875rem] font-medium leading-none text-[var(--uv-muted)]">
                  {keyVersion}
                </span>
              </NavLink>
            </li>
          </ul>
        </div>

        <div>
          <p className="mb-2 px-2.5 text-[0.6875rem] font-semibold uppercase tracking-[0.06em] text-[var(--uv-muted)]">
            Developers
          </p>
          <ul className="space-y-1">
            <li>
              <NavLink
                to="/developers/console"
                className={({ isActive }) => navLinkClass(isActive)}
              >
                <span className="flex items-center gap-2.5">
                  <Terminal className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>Console</span>
                </span>
              </NavLink>
            </li>
            <li>
              <Link
                to="/docs"
                className={navLinkClass(location.pathname.startsWith("/docs"))}
              >
                <span className="flex items-center gap-2.5">
                  <BookOpen className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>Docs</span>
                </span>
              </Link>
            </li>
          </ul>
        </div>
      </nav>

      {/* Sidebar Footer */}
      <div className="shrink-0 space-y-3 border-t border-[var(--uv-border)] p-3.5">
        <div className="flex items-center gap-2 rounded-[6px] border border-[#A7F3D0] bg-[var(--uv-emerald-tint)] px-2.5 py-1.5">
          <span
            className="h-2 w-2 shrink-0 rounded-full bg-[var(--uv-emerald)]"
            aria-hidden="true"
          />
          <span className="text-[0.75rem] font-medium leading-tight text-[var(--uv-emerald)]">
            Zero-PII Logging Active
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 px-1">
          <button
            type="button"
            onClick={() => setTeamOpen(true)}
            title="Manage workspace team & invites"
            className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[6px] py-1 text-left transition-colors hover:bg-[var(--uv-subtle)]"
          >
            <div
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] bg-[var(--uv-brand)] text-[0.6875rem] font-semibold tracking-wide text-white"
              aria-hidden="true"
            >
              {user?.initials ?? "AC"}
            </div>
            <div className="min-w-0">
              <p className="truncate text-[0.8125rem] font-semibold leading-tight text-[var(--uv-ink)]">
                {user?.workspaceName ?? "Acme Corp."}
              </p>
              <p className="truncate text-[0.75rem] leading-tight text-[var(--uv-muted)]">
                Production · {user?.role ?? "DPO"}
              </p>
            </div>
          </button>

          <button
            type="button"
            title={user ? "Sign out" : "Sign in"}
            aria-label={user ? "Sign out" : "Sign in"}
            onClick={async () => {
              if (user) {
                await signOut();
              }
              navigate("/login");
            }}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--uv-muted)] hover:bg-[var(--uv-subtle)] hover:text-[var(--uv-ink)]"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh bg-[var(--uv-canvas)] text-[var(--uv-ink)]">
      {/* Desktop Fixed Sidebar (220px) */}
      <aside className="hidden border-r border-[var(--uv-border)] lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:block lg:w-[220px]">
        {sidebarContent}
      </aside>

      {/* Tablet / Mobile Drawer (<1024px inferred responsive adaptation) */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-[#0B0F17]/30 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-[260px] max-w-[82vw] border-r border-[var(--uv-border)] shadow-xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-h-dvh flex-col lg:pl-[220px]">
        <header
          className={[
            "sticky top-0 z-20 flex min-h-[64px] items-center justify-between gap-4 border-b border-[var(--uv-border)] bg-[var(--uv-card)] px-4 py-2.5 sm:px-7",
            fullBleed ? "lg:hidden" : "",
          ].join(" ")}
        >
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] text-[var(--uv-ink)] hover:bg-[var(--uv-subtle)] lg:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-4 w-4" />
            </button>

            <div className="min-w-0">
              <p className="truncate text-[0.75rem] font-medium leading-tight text-[var(--uv-muted)]">
                {breadcrumb}
              </p>
              {fullBleed ? (
                <p className="truncate text-[1.125rem] font-semibold leading-snug tracking-[-0.015em] text-[var(--uv-ink)]">
                  {title}
                </p>
              ) : (
                <h1 className="truncate text-[1.125rem] font-semibold leading-snug tracking-[-0.015em] text-[var(--uv-ink)]">
                  {title}
                </h1>
              )}
            </div>
          </div>

          {rightAction && (
            <div className="flex shrink-0 items-center gap-2.5">
              {rightAction}
            </div>
          )}
        </header>

        {fullBleed ? (
          <main className="flex flex-1 flex-col">{children}</main>
        ) : (
          <main className="mx-auto w-full max-w-[1220px] flex-1 px-4 py-6 sm:px-7">
            {children}
          </main>
        )}
      </div>

      <TeamModal open={teamOpen} onClose={() => setTeamOpen(false)} />
    </div>
  );
}
