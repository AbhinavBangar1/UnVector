import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { User } from "@supabase/supabase-js";
import { isSupabaseConfigured, supabase } from "./supabase";

export interface AuthSessionUser {
  email: string;
  fullName: string;
  workspaceName: string;
  initials: string;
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
    password: string
  ) => Promise<AuthActionResult>;
  signInWithOAuth: (provider: "google" | "github") => Promise<AuthActionResult>;
  signInWithSso: (email: string) => Promise<AuthActionResult>;
  resetPassword: (email: string) => Promise<AuthActionResult>;
  signOut: () => Promise<void>;
}

const DEMO_STORAGE_KEY = "unvector_session";

function computeInitials(workspaceName: string): string {
  const words = workspaceName.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return (workspaceName.trim().slice(0, 2) || "AC").toUpperCase();
}

function mapSupabaseUser(user: User): AuthSessionUser {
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
    email: user.email ?? "dpo@acmecorp.com",
    fullName,
    workspaceName,
    initials: computeInitials(workspaceName),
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
      email: parsed.email?.trim() || "dpo@acmecorp.com",
      fullName: parsed.fullName?.trim() || "Alex Rivera",
      workspaceName,
      initials: computeInitials(workspaceName),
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

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setUser(data.session?.user ? mapSupabaseUser(data.session.user) : null);
      setLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setUser(session?.user ? mapSupabaseUser(session.user) : null);
      setLoading(false);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const persistDemoUser = useCallback(
    (next: Omit<AuthSessionUser, "initials">) => {
      const full: AuthSessionUser = {
        ...next,
        initials: computeInitials(next.workspaceName),
      };
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(full));
      setUser(full);
    },
    []
  );

  const signInWithPassword = useCallback(
    async (email: string, password: string): Promise<AuthActionResult> => {
      if (!supabase) {
        persistDemoUser({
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
      password: string
    ): Promise<AuthActionResult> => {
      if (!supabase) {
        persistDemoUser({
          email,
          fullName,
          workspaceName,
          provider: "credentials",
        });
        return {};
      }
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/`,
          data: {
            full_name: fullName,
            workspace_name: workspaceName,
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
        persistDemoUser({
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
        persistDemoUser({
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

  const signOut = useCallback(async () => {
    localStorage.removeItem(DEMO_STORAGE_KEY);
    if (supabase) {
      await supabase.auth.signOut();
    }
    setUser(null);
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
