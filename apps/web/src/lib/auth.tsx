import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { User } from "@supabase/supabase-js";
import type { WorkspaceRole } from "@unvector/shared";
import { api } from "./api";
import { isSupabaseConfigured, supabase } from "./supabase";

export interface AuthSessionUser {
  id: string;
  email: string;
  fullName: string;
  workspaceId: string;
  workspaceName: string;
  initials: string;
  role: WorkspaceRole;
  provider: string;
}

interface AuthActionResult {
  error?: string;
  needsEmailConfirmation?: boolean;
}

interface AuthContextValue {
  user: AuthSessionUser | null;
  loading: boolean;
  isSupabaseEnabled: boolean;
  signInWithPassword: (email: string, password: string) => Promise<AuthActionResult>;
  signUp: (
    fullName: string,
    email: string,
    workspaceName: string,
    password: string,
    inviteToken?: string
  ) => Promise<AuthActionResult>;
  signInWithOAuth: (provider: "google" | "github") => Promise<AuthActionResult>;
  signInWithSso: (email: string) => Promise<AuthActionResult>;
  resetPassword: (email: string) => Promise<AuthActionResult>;
  refreshWorkspace: () => Promise<void>;
  signOut: () => Promise<void>;
}

const DEMO_STORAGE_KEY = "unvector_session";
export const PENDING_INVITE_KEY = "unvector_pending_invite";

function computeInitials(workspaceName: string): string {
  const words = workspaceName.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return (workspaceName.trim().slice(0, 2) || "AC").toUpperCase();
}

function mapBaseSupabaseUser(user: User): AuthSessionUser {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const fullName =
    (typeof meta.full_name === "string" && meta.full_name.trim()) ||
    (typeof meta.name === "string" && meta.name.trim()) ||
    user.email?.split("@")[0] ||
    "DPO Operator";
  const workspaceName =
    (typeof meta.workspace_name === "string" && meta.workspace_name.trim()) ||
    "Acme Corp.";
  const provider =
    typeof user.app_metadata?.provider === "string"
      ? user.app_metadata.provider
      : "email";

  return {
    id: user.id,
    email: user.email ?? "dpo@acmecorp.com",
    fullName,
    workspaceId: "00000000-0000-4000-8000-000000000001",
    workspaceName,
    initials: computeInitials(workspaceName),
    role: "DPO",
    provider,
  };
}

function readDemoSession(): AuthSessionUser | null {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthSessionUser>;
    const workspaceName = parsed.workspaceName?.trim() || "Acme Corp.";
    return {
      id: parsed.id || "usr-founder-demo",
      email: parsed.email?.trim() || "dpo@acmecorp.com",
      fullName: parsed.fullName?.trim() || "Alex Rivera",
      workspaceId: parsed.workspaceId || "00000000-0000-4000-8000-000000000001",
      workspaceName,
      initials: computeInitials(workspaceName),
      role: parsed.role || "OWNER",
      provider: parsed.provider || "demo",
    };
  } catch {
    return null;
  }
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthSessionUser | null>(() =>
    isSupabaseConfigured ? null : readDemoSession()
  );
  const [loading, setLoading] = useState<boolean>(isSupabaseConfigured);

  const hydrateWorkspaceMembership = useCallback(
    async (base: AuthSessionUser, inviteTokenHint?: string): Promise<AuthSessionUser> => {
      const pendingToken =
        inviteTokenHint || localStorage.getItem(PENDING_INVITE_KEY) || undefined;
      try {
        const res = await api.getMyWorkspace();
        localStorage.removeItem(PENDING_INVITE_KEY);
        return {
          ...base,
          workspaceId: res.workspace.id,
          workspaceName: res.workspace.name,
          initials: computeInitials(res.workspace.name),
          role: res.member.role,
        };
      } catch {
        try {
          const boot = await api.bootstrapWorkspace({
            workspaceName: pendingToken ? undefined : base.workspaceName,
            fullName: base.fullName,
            email: base.email,
            inviteToken: pendingToken,
          });
          localStorage.removeItem(PENDING_INVITE_KEY);
          return {
            ...base,
            workspaceId: boot.workspace.id,
            workspaceName: boot.workspace.name,
            initials: computeInitials(boot.workspace.name),
            role: boot.member.role,
          };
        } catch {
          return base;
        }
      }
    },
    []
  );

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    let active = true;
    let lastHydratedKey: string | null = null;

    const syncUser = async (supaUser: User | null) => {
      if (!supaUser) {
        lastHydratedKey = null;
        if (active) {
          setUser(null);
          setLoading(false);
        }
        return;
      }

      const meta = (supaUser.user_metadata ?? {}) as Record<string, unknown>;
      const inviteHint =
        typeof meta.invite_token === "string" ? meta.invite_token : undefined;
      const base = mapBaseSupabaseUser(supaUser);

      // Unblock UI immediately instead of waiting on backend cold-starts
      if (active) {
        setUser((prev) => (prev?.id === base.id ? prev : base));
        setLoading(false);
      }

      const dedupeKey = `${supaUser.id}:${inviteHint ?? ""}`;
      if (lastHydratedKey === dedupeKey) return;
      lastHydratedKey = dedupeKey;

      const hydrated = await hydrateWorkspaceMembership(base, inviteHint);
      if (active) {
        setUser(hydrated);
      }
    };

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      void syncUser(session?.user ?? null);
    });

    supabase.auth.getSession().then(({ data }) => {
      void syncUser(data.session?.user ?? null);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [hydrateWorkspaceMembership]);

  const persistDemoUser = useCallback(
    async (
      next: Omit<AuthSessionUser, "initials" | "workspaceId" | "role"> & {
        inviteToken?: string;
      }
    ) => {
      const base: AuthSessionUser = {
        ...next,
        workspaceId: "00000000-0000-4000-8000-000000000001",
        initials: computeInitials(next.workspaceName),
        role: "OWNER",
      };
      const hydrated = await hydrateWorkspaceMembership(base, next.inviteToken);
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(hydrated));
      setUser(hydrated);
    },
    [hydrateWorkspaceMembership]
  );

  const signInWithPassword = useCallback(
    async (email: string, password: string): Promise<AuthActionResult> => {
      if (!supabase) {
        await persistDemoUser({
          id: "usr-founder-demo",
          email,
          fullName: email.split("@")[0] || "Alex Rivera",
          workspaceName: "Acme Corp.",
          provider: "credentials",
        });
        return {};
      }
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      return error ? { error: error.message } : {};
    },
    [persistDemoUser]
  );

  const signUp = useCallback(
    async (
      fullName: string,
      email: string,
      workspaceName: string,
      password: string,
      inviteToken?: string
    ): Promise<AuthActionResult> => {
      if (!supabase) {
        await persistDemoUser({
          id: `usr-${Date.now()}`,
          email,
          fullName,
          workspaceName: workspaceName || "Acme Corp.",
          provider: "credentials",
          inviteToken,
        });
        return {};
      }

      if (inviteToken) {
        localStorage.setItem(PENDING_INVITE_KEY, inviteToken);
      }

      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/`,
          data: {
            full_name: fullName,
            workspace_name: workspaceName || undefined,
            invite_token: inviteToken || undefined,
          },
        },
      });
      if (error) return { error: error.message };
      if (!data.session) {
        return { needsEmailConfirmation: true };
      }
      return {};
    },
    [persistDemoUser]
  );

  const signInWithOAuth = useCallback(
    async (provider: "google" | "github"): Promise<AuthActionResult> => {
      if (!supabase) {
        await persistDemoUser({
          id: "usr-founder-demo",
          email: "dpo@acmecorp.com",
          fullName: "Alex Rivera",
          workspaceName: "Acme Corp.",
          provider,
        });
        return {};
      }
      const { error } = await supabase.auth.signInWithOAuth({
        provider,
        options: {
          redirectTo: `${window.location.origin}/`,
        },
      });
      return error ? { error: error.message } : {};
    },
    [persistDemoUser]
  );

  const signInWithSso = useCallback(
    async (email: string): Promise<AuthActionResult> => {
      const domain = email.includes("@") ? email.split("@")[1]?.trim() : "";
      if (!supabase) {
        await persistDemoUser({
          id: "usr-founder-demo",
          email: email || "dpo@acmecorp.com",
          fullName: "Alex Rivera",
          workspaceName: "Acme Corp.",
          provider: "sso",
        });
        return {};
      }
      if (!domain) {
        return { error: "Enter your work email above so we can locate your SSO domain." };
      }
      const { data, error } = await supabase.auth.signInWithSSO({
        domain,
        options: {
          redirectTo: `${window.location.origin}/`,
        },
      });
      if (error) return { error: error.message };
      if (data?.url) {
        window.location.assign(data.url);
      }
      return {};
    },
    [persistDemoUser]
  );

  const resetPassword = useCallback(async (email: string): Promise<AuthActionResult> => {
    if (!supabase) return {};
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/login`,
    });
    return error ? { error: error.message } : {};
  }, []);

  const refreshWorkspace = useCallback(async () => {
    if (!user) return;
    const hydrated = await hydrateWorkspaceMembership(user);
    setUser(hydrated);
  }, [hydrateWorkspaceMembership, user]);

  const signOut = useCallback(async () => {
    localStorage.removeItem(DEMO_STORAGE_KEY);
    localStorage.removeItem(PENDING_INVITE_KEY);
    setUser(null);
    if (supabase) {
      void supabase.auth.signOut({ scope: "local" }).catch(() => {});
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isSupabaseEnabled: isSupabaseConfigured,
        signInWithPassword,
        signUp,
        signInWithOAuth,
        signInWithSso,
        resetPassword,
        refreshWorkspace,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
