import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { UnVectorLogo } from "../components/UnVectorLogo";
import { api, type InvitePreviewResponse } from "../lib/api";
import { PENDING_INVITE_KEY, useAuth } from "../lib/auth";

interface AuthPageProps {
  mode: "login" | "signup";
}

function GoogleIcon() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

function GitHubIcon() {
  return (
    <svg className="h-4 w-4 shrink-0 fill-[#0B0F17]" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.57.11.78-.25.78-.55 0-.27-.01-1.17-.02-2.12-3.2.69-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.02 1.76 2.69 1.25 3.35.96.1-.74.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.18-3.09-.12-.29-.51-1.46.11-3.05 0 0 .97-.31 3.17 1.18a10.98 10.98 0 0 1 5.78 0c2.2-1.49 3.16-1.18 3.16-1.18.63 1.59.24 2.76.12 3.05.74.81 1.18 1.83 1.18 3.09 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.14 0 1.54-.01 2.79-.01 3.17 0 .31.21.67.79.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  );
}

function EnterpriseSsoIcon() {
  return (
    <svg
      className="h-4 w-4 shrink-0 text-[#374151]"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function AuthPage({ mode }: AuthPageProps) {
  const isLogin = mode === "login";
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const inviteToken = searchParams.get("invite")?.trim() || undefined;
  const { signInWithPassword, signUp, signInWithOAuth, signInWithSso, resetPassword } =
    useAuth();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [password, setPassword] = useState("");
  const [invitePreview, setInvitePreview] = useState<InvitePreviewResponse | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!inviteToken) {
      setInvitePreview(null);
      return;
    }
    localStorage.setItem(PENDING_INVITE_KEY, inviteToken);
    let active = true;
    api
      .previewWorkspaceInvite(inviteToken)
      .then((res) => {
        if (!active) return;
        setInvitePreview(res);
        if (res.email) setEmail((prev) => prev || res.email);
      })
      .catch(() => {
        if (active) setError("This invite link is invalid or has expired.");
      });
    return () => {
      active = false;
    };
  }, [inviteToken]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError("Enter your work email.");
      return;
    }
    if (!isLogin && !fullName.trim()) {
      setError("Enter your full name.");
      return;
    }
    if (!isLogin && !inviteToken && !workspaceName.trim()) {
      setError("Enter a workspace name.");
      return;
    }
    if (!isLogin && password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    if (isLogin && !password) {
      setError("Enter your password.");
      return;
    }

    setSubmitting(true);
    try {
      const res = isLogin
        ? await signInWithPassword(trimmedEmail, password)
        : await signUp(
            fullName.trim(),
            trimmedEmail,
            workspaceName.trim(),
            password,
            inviteToken
          );

      if (res.error) {
        setError(res.error);
        return;
      }
      if (res.needsEmailConfirmation) {
        setNotice("Check your work email to confirm your account, then sign in.");
        return;
      }
      navigate("/");
    } finally {
      setSubmitting(false);
    }
  };

  const handleOAuth = async (provider: "google" | "github") => {
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const res = await signInWithOAuth(provider);
      if (res.error) {
        setError(res.error);
        return;
      }
      navigate("/");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSso = async () => {
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const res = await signInWithSso(email.trim());
      if (res.error) {
        setError(res.error);
        return;
      }
      navigate("/");
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotPassword = async () => {
    setError(null);
    setNotice(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError("Enter your work email above first to receive a reset link.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await resetPassword(trimmedEmail);
      if (res.error) {
        setError(res.error);
        return;
      }
      setNotice("Password reset link sent to your work email.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[var(--uv-canvas)] px-4 py-10 text-[var(--uv-ink)]">
      <div className="w-full max-w-[420px] rounded-[12px] border border-[#E5E7EB] bg-white p-9 shadow-[0_2px_8px_rgba(11,15,23,0.04)]">
        {/* Logo */}
        <div className="flex justify-center">
          <UnVectorLogo size={42} wordmarkClassName="text-[1.875rem] tracking-[-0.035em]" />
        </div>

        {/* Heading (no subtitle, matching Penpot spec) */}
        <h1 className="mt-2 text-center text-[18px] font-semibold leading-[1.45] text-[#0B0F17]">
          {isLogin
            ? "Sign in to your workspace"
            : invitePreview
              ? `Join ${invitePreview.workspaceName}`
              : "Create your UnVector workspace"}
        </h1>

        {invitePreview && !isLogin && (
          <div className="mt-4 rounded-[8px] border border-[#BFDBFE] bg-[var(--uv-blue-tint)] px-3 py-2 text-center text-[12px] font-medium text-[#1D4ED8]">
            You&apos;ve been invited as <span className="font-mono font-semibold">{invitePreview.role}</span>
          </div>
        )}

        {isLogin && (
          <div className="mt-5 flex items-center justify-between gap-3 rounded-[8px] border border-[#E5E7EB] bg-[#FAF9F6] px-3.5 py-2.5 text-[12px] text-[#4B5563]">
            <div className="min-w-0">
              <p className="font-medium text-[#111827]">Reviewer / Demo account</p>
              <p className="truncate text-[#6B7280]">
                demo@unvector.dev · unvector-demo-2026
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setEmail("demo@unvector.dev");
                setPassword("unvector-demo-2026");
                setError(null);
              }}
              className="shrink-0 rounded-[6px] border border-[#D1D5DB] bg-white px-2.5 py-1 text-[11px] font-medium text-[#111827] hover:bg-[#F3F4F6]"
            >
              Fill
            </button>
          </div>
        )}

        {/* Credentials Form */}
        <form
          onSubmit={handleSubmit}
          className={isLogin ? "mt-5 space-y-3.5" : "mt-8 space-y-3.5"}
          noValidate
        >
          {!isLogin && (
            <div>
              <label
                htmlFor="auth-full-name"
                className="block text-[12px] font-medium text-[#374151]"
              >
                Full name
              </label>
              <input
                id="auth-full-name"
                type="text"
                autoComplete="name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Alex Rivera"
                className="mt-1.5 h-[40px] w-full rounded-[8px] border border-[#D1D5DB] bg-white px-3 text-[13px] text-[#0B0F17] placeholder:text-[#9CA3AF] focus:border-[#0B0F17] focus:outline-none"
              />
            </div>
          )}

          <div>
            <label
              htmlFor="auth-email"
              className="block text-[12px] font-medium text-[#374151]"
            >
              Work email
            </label>
            <input
              id="auth-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="dpo@acmecorp.com"
              className="mt-1.5 h-[40px] w-full rounded-[8px] border border-[#D1D5DB] bg-white px-3 text-[13px] text-[#0B0F17] placeholder:text-[#9CA3AF] focus:border-[#0B0F17] focus:outline-none"
            />
          </div>

          {!isLogin && !inviteToken && (
            <div>
              <label
                htmlFor="auth-workspace"
                className="block text-[12px] font-medium text-[#374151]"
              >
                Workspace name
              </label>
              <input
                id="auth-workspace"
                type="text"
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
                placeholder="Acme Corp."
                className="mt-1.5 h-[40px] w-full rounded-[8px] border border-[#D1D5DB] bg-white px-3 text-[13px] text-[#0B0F17] placeholder:text-[#9CA3AF] focus:border-[#0B0F17] focus:outline-none"
              />
            </div>
          )}

          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="auth-password"
                className="block text-[12px] font-medium text-[#374151]"
              >
                Password
              </label>
              {isLogin && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleForgotPassword}
                  className="text-[12px] font-medium text-[#6B7280] hover:text-[#0B0F17] disabled:opacity-50"
                >
                  Forgot password?
                </button>
              )}
            </div>
            <input
              id="auth-password"
              type="password"
              autoComplete={isLogin ? "current-password" : "new-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={isLogin ? "••••••••••••" : "Minimum 6 characters"}
              className="mt-1.5 h-[40px] w-full rounded-[8px] border border-[#D1D5DB] bg-white px-3 text-[13px] text-[#0B0F17] placeholder:text-[#9CA3AF] focus:border-[#0B0F17] focus:outline-none"
            />
          </div>

          {error && (
            <p className="text-[12px] font-medium text-[#B91C1C]" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="text-[12px] font-medium text-[#067647]" role="status">
              {notice}
            </p>
          )}

          <div className="pt-1">
            <button
              type="submit"
              disabled={submitting}
              className="h-[42px] w-full rounded-[8px] bg-[#0B0F17] text-[13px] font-semibold text-white transition-colors hover:bg-[#1F2937] disabled:opacity-50"
            >
              {submitting
                ? isLogin
                  ? "Signing in..."
                  : inviteToken
                    ? "Joining workspace..."
                    : "Creating workspace..."
                : isLogin
                  ? "Sign in"
                  : inviteToken
                    ? "Join workspace"
                    : "Create workspace"}
            </button>
          </div>
        </form>

        {/* Divider */}
        <div className="my-5 flex items-center gap-3">
          <div className="h-px flex-1 bg-[#E5E7EB]" />
          <span className="text-[12px] text-[#6B7280]">or continue with</span>
          <div className="h-px flex-1 bg-[#E5E7EB]" />
        </div>

        {/* Social Auth Buttons */}
        <div className="space-y-2.5">
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleOAuth("google")}
              aria-label={isLogin ? "Continue with Google" : "Sign up with Google"}
              title={isLogin ? "Continue with Google" : "Sign up with Google"}
              className="flex h-[40px] w-full items-center justify-center rounded-[8px] border border-[#E5E7EB] bg-white transition-colors hover:bg-[#FAF9F6] disabled:opacity-50"
            >
              <GoogleIcon />
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={() => handleOAuth("github")}
              aria-label={isLogin ? "Continue with GitHub" : "Sign up with GitHub"}
              title={isLogin ? "Continue with GitHub" : "Sign up with GitHub"}
              className="flex h-[40px] w-full items-center justify-center rounded-[8px] border border-[#E5E7EB] bg-white transition-colors hover:bg-[#FAF9F6] disabled:opacity-50"
            >
              <GitHubIcon />
            </button>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={handleSso}
            className="flex h-[40px] w-full items-center justify-center gap-2.5 rounded-[8px] border border-[#E5E7EB] bg-white text-[13px] font-medium text-[#111827] transition-colors hover:bg-[#FAF9F6] disabled:opacity-50"
          >
            <EnterpriseSsoIcon />
            <span>Continue with Enterprise SSO</span>
          </button>
        </div>

        {/* Switch Mode Link */}
        <p className="mt-5 text-center text-[12px] font-medium text-[#4B5563]">
          {isLogin ? (
            <>
              Don&apos;t have a workspace?{" "}
              <Link to="/signup" className="text-[#0B0F17] underline-offset-2 hover:underline">
                Create account
              </Link>
            </>
          ) : (
            <>
              Already have a workspace?{" "}
              <Link to="/login" className="text-[#0B0F17] underline-offset-2 hover:underline">
                Sign in
              </Link>
            </>
          )}
        </p>
      </div>

      {/* Security Footer */}
      <p className="mt-5 text-center text-[11px] text-[#9CA3AF]">
        Zero-PII audit trail &nbsp;·&nbsp; Ed25519 signed receipts &nbsp;·&nbsp; SOC 2 &amp; GDPR ready
      </p>
    </div>
  );
}
