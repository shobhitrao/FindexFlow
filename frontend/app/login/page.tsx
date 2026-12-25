/**
 * FindexFlow - AI Knowledge Workspace
 * frontend/app/login/page.tsx
 *
 * Authentication interface for FindexFlow (Sign In, Sign Up, and Password Reset).
 * https://findexflow.app
 */

"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { startDemoSession } from "../demoAuth";

const API = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"
).replace(/\/$/, "");

export default function LoginPage() {
  const [mode, setMode] = useState<"login" | "register" | "forgot">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [storageWarning, setStorageWarning] = useState("");
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [rememberMe, setRememberMe] = useState(true);
  const [nextPath, setNextPath] = useState("/");

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const urlMode = params.get("mode");
      if (urlMode === "register" || urlMode === "login") {
        setMode(urlMode);
      }
      const rawNext = params.get("next") || "/";
      if (rawNext.startsWith("/") && !rawNext.startsWith("//")) {
        setNextPath(rawNext);
      }
      const savedEmail = localStorage.getItem("findexflow_remember_email");
      if (savedEmail) {
        setEmail(savedEmail);
        setRememberMe(true);
      }
      const savedTheme = localStorage.getItem("findexflow_theme");
      if (savedTheme === "dark" || savedTheme === "light") {
        setTheme(savedTheme);
        document.documentElement.setAttribute("data-theme", savedTheme);
      } else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
        setTheme("dark");
        document.documentElement.setAttribute("data-theme", "dark");
      }
    }

    const controller = new AbortController();
    fetch(API + "/api/health", { cache: "no-store", signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && data.persistent_database === false) {
          setStorageWarning(
            typeof data.database_warning === "string" && data.database_warning.trim()
              ? data.database_warning
              : "Backend DATABASE_URL is not configured. Accounts and documents may reset when the server restarts."
          );
        }
      })
      .catch(() => {
        // Ignore network warmup failures on initial mount.
      });

    return () => controller.abort();
  }, []);

  async function handleDemoLogin() {
    setError("");
    setNotice("");
    setDemoLoading(true);
    try {
      await startDemoSession();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to start live demo. Please check your connection and try again."
      );
      setDemoLoading(false);
    }
  }

  function toggleTheme() {
    const nextTheme = theme === "light" ? "dark" : "light";
    setTheme(nextTheme);
    if (typeof window !== "undefined") {
      localStorage.setItem("findexflow_theme", nextTheme);
      document.documentElement.setAttribute("data-theme", nextTheme);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    setLoading(true);

    if (mode === "forgot") {
      if (password.length < 8) {
        setError("New password must be at least 8 characters long.");
        setLoading(false);
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match. Please verify both fields.");
        setLoading(false);
        return;
      }

      try {
        const response = await fetch(API + "/api/auth/reset-password", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ email, new_password: password }),
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
          throw new Error(
            typeof data.detail === "string"
              ? data.detail
              : "Failed to reset password. Please try again."
          );
        }

        setNotice("Password reset. Sign in with your new password.");
        setMode("login");
        setPassword("");
        setConfirmPassword("");
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Unable to connect to server. Please check your network or try again."
        );
      } finally {
        setLoading(false);
      }
      return;
    }

    try {
      const endpoint =
        mode === "login"
          ? "/api/auth/login"
          : "/api/auth/register";

      const body =
        mode === "login"
          ? { email, password }
          : { email, password, display_name: name };

      const response = await fetch(API + endpoint, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        cache: "no-store",
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(
          typeof data.detail === "string"
            ? data.detail
            : "Authentication failed. Please try again."
        );
      }

      if (typeof window !== "undefined") {
        if (data.token) {
          localStorage.setItem("findexflow_token", data.token);
        }
        if (data.user) {
          try {
            localStorage.setItem("findexflow_user_cache", JSON.stringify(data.user));
          } catch {
            // Ignore storage quota errors
          }
        }
        if (rememberMe && email) {
          localStorage.setItem("findexflow_remember_email", email.trim());
        } else {
          localStorage.removeItem("findexflow_remember_email");
        }
      }

      window.location.replace(nextPath);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to connect to server. Please check your network or try again."
      );
    } finally {
      setLoading(false);
    }
  }

  const isDark = theme === "dark";

  return (
    <main
      className="login-page"
      style={{
        ...styles.page,
        background: isDark ? "#0b111e" : "#fbf9f4",
        color: isDark ? "#f3f6fa" : "#0d2137",
      }}
    >
      <section
        className="login-card"
        style={{
          ...styles.card,
          background: isDark ? "#131d2e" : "#ffffff",
          borderColor: isDark ? "#24344d" : "#e8e5dc",
          boxShadow: isDark
            ? "0 20px 60px rgba(0, 0, 0, 0.6)"
            : "0 24px 60px -10px rgba(12, 35, 64, 0.16), 0 10px 24px -4px rgba(12, 35, 64, 0.08), 0 0 1px rgba(12, 35, 64, 0.12)",
        }}
      >
        <div style={styles.cardTopRow}>
          <div style={styles.logo}>
            <img
              src="/logo.png"
              alt="FindexFlow"
              width={32}
              height={32}
              loading="eager"
              decoding="sync"
              style={{ width: "32px", height: "32px", objectFit: "contain", display: "block" }}
            />
          </div>

          <button
            type="button"
            className="login-theme-btn"
            onClick={toggleTheme}
            style={{
              ...styles.themeBtn,
              background: isDark ? "#172235" : "#fbf9f4",
              borderColor: isDark ? "#283a54" : "#e2dfd5",
              color: isDark ? "#94a3b8" : "#475569",
            }}
            title={isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
            aria-label="Toggle theme"
          >
            {isDark ? (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="5" />
                <line x1="12" y1="1" x2="12" y2="3" />
                <line x1="12" y1="21" x2="12" y2="23" />
                <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                <line x1="1" y1="12" x2="3" y2="12" />
                <line x1="21" y1="12" x2="23" y2="12" />
                <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
                <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
              </svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            )}
          </button>
        </div>

        <h1 className="login-brand" style={{ ...styles.brand, color: isDark ? "#f3f6fa" : "#0d2137" }}>FindexFlow</h1>
        <p className="login-subtitle" style={{ ...styles.subtitle, color: isDark ? "#94a3b8" : "#64748b" }}>
          Your documents. Your knowledge. One workspace.
        </p>

        {mode !== "forgot" ? (
          <div className="login-tabs" style={{ ...styles.tabs, background: isDark ? "#101826" : "#f4f2ed" }}>
            <button
              type="button"
              className={`login-tab-btn ${mode === "login" ? "login-tab-btn-active" : ""}`}
              onClick={() => {
                setMode("login");
                setError("");
                setNotice("");
              }}
              style={{
                ...styles.tab,
                color: isDark ? "#94a3b8" : "#64748b",
                ...(mode === "login"
                  ? {
                      background: isDark ? "#1f2f47" : "#ffffff",
                      color: isDark ? "#f3f6fa" : "#0d2137",
                      boxShadow: isDark ? "0 2px 8px rgba(0,0,0,0.3)" : "0 2px 6px rgba(0,0,0,0.06)",
                    }
                  : {}),
              }}
            >
              Sign in
            </button>

            <button
              type="button"
              className={`login-tab-btn ${mode === "register" ? "login-tab-btn-active" : ""}`}
              onClick={() => {
                setMode("register");
                setError("");
                setNotice("");
              }}
              style={{
                ...styles.tab,
                color: isDark ? "#94a3b8" : "#64748b",
                ...(mode === "register"
                  ? {
                      background: isDark ? "#1f2f47" : "#ffffff",
                      color: isDark ? "#f3f6fa" : "#0d2137",
                      boxShadow: isDark ? "0 2px 8px rgba(0,0,0,0.3)" : "0 2px 6px rgba(0,0,0,0.06)",
                    }
                  : {}),
              }}
            >
              Create account
            </button>
          </div>
        ) : (
          <div style={{ marginBottom: "20px" }}>
            <button
              type="button"
              className="login-link-btn login-back-btn"
              onClick={() => {
                setMode("login");
                setError("");
                setNotice("");
              }}
              style={{
                background: "transparent",
                border: "none",
                color: "#3b82f6",
                fontSize: "13px",
                fontWeight: 600,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                padding: 0,
              }}
            >
              ← Back to Sign in
            </button>
          </div>
        )}

        <h2 style={{ ...styles.heading, color: isDark ? "#f3f6fa" : "#0d2137" }}>
          {mode === "login"
            ? "Sign in"
            : mode === "register"
            ? "Create your account"
            : "Reset your password"}
        </h2>

        <p className="login-description" style={{ ...styles.description, color: isDark ? "#94a3b8" : "#64748b" }}>
          {mode === "login"
            ? "Sign in to access your private document workspace."
            : mode === "register"
            ? "Register to start your personal document workspace."
            : "Enter your registered email to set a new password."}
        </p>

        <form className="login-form" onSubmit={handleSubmit} method="POST" style={styles.form}>
          {storageWarning && (
            <div
              role="status"
              style={{
                ...styles.error,
                background: isDark ? "#3b2a09" : "#fffbeb",
                borderColor: isDark ? "#92400e" : "#fcd34d",
                color: isDark ? "#fde68a" : "#92400e",
                fontWeight: 500,
                lineHeight: 1.5,
              }}
            >
              {storageWarning}
            </div>
          )}

          {notice && (
            <div
              role="status"
              style={{
                ...styles.error,
                background: isDark ? "#064e3b" : "#ecfdf5",
                borderColor: isDark ? "#059669" : "#a7f3d0",
                color: isDark ? "#a7f3d0" : "#065f46",
                fontWeight: 600,
              }}
            >
              {notice}
            </div>
          )}

          {mode === "register" && (
            <label htmlFor="name" style={{ ...styles.label, color: isDark ? "#f1f5f9" : "#0d2137" }}>
              Full name
              <input
                id="name"
                name="name"
                style={{
                  ...styles.input,
                  background: isDark ? "#172235" : "#fff",
                  color: isDark ? "#f1f5f9" : "#0d2137",
                  borderColor: isDark ? "#283a54" : "#e2e8f0",
                }}
                type="text"
                placeholder="Your name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                minLength={1}
                maxLength={80}
                autoComplete="name"
                required
              />
            </label>
          )}

          <label htmlFor="email" style={{ ...styles.label, color: isDark ? "#f1f5f9" : "#0d2137" }}>
            Email address
            <input
              id="email"
              name="email"
              style={{
                ...styles.input,
                background: isDark ? "#172235" : "#fff",
                color: isDark ? "#f1f5f9" : "#0d2137",
                borderColor: isDark ? "#283a54" : "#e2e8f0",
              }}
              type="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
            />
          </label>

          <div style={{ display: "grid", gap: "8px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <label htmlFor="password" style={{ fontSize: "13px", fontWeight: 600, color: isDark ? "#f1f5f9" : "#0d2137", margin: 0, cursor: "pointer" }}>
                {mode === "forgot" ? "New password" : "Password"}
              </label>
              {mode === "login" && (
                <button
                  type="button"
                  className="login-link-btn"
                  onClick={() => {
                    setMode("forgot");
                    setError("");
                    setNotice("");
                  }}
                  style={{
                    background: "transparent",
                    border: "none",
                    color: "#3b82f6",
                    fontSize: "12px",
                    fontWeight: 600,
                    cursor: "pointer",
                    padding: 0,
                    transition: "color 0.15s ease",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.color = "#60a5fa";
                    e.currentTarget.style.textDecoration = "underline";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.color = "#3b82f6";
                    e.currentTarget.style.textDecoration = "none";
                  }}
                >
                  Forgot password?
                </button>
              )}
            </div>

            <div style={{ position: "relative", width: "100%" }}>
              <input
                id="password"
                name="password"
                style={{
                  ...styles.input,
                  background: isDark ? "#172235" : "#fff",
                  color: isDark ? "#f1f5f9" : "#0d2137",
                  borderColor: isDark ? "#283a54" : "#e2e8f0",
                  paddingRight: "44px",
                }}
                type={showPassword ? "text" : "password"}
                placeholder={mode === "forgot" ? "New password (min. 8 characters)" : "At least 8 characters"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={8}
                maxLength={128}
                autoComplete={
                  mode === "login" ? "current-password" : "new-password"
                }
                required
              />
              <button
                type="button"
                className="login-eye-btn"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                title={showPassword ? "Hide password" : "Show password"}
                tabIndex={-1}
                style={{
                  position: "absolute",
                  right: "8px",
                  top: "50%",
                  transform: "translateY(-50%)",
                  background: showPassword ? "rgba(37, 99, 235, 0.12)" : "transparent",
                  border: "none",
                  padding: "6px",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: showPassword
                    ? (isDark ? "#60a5fa" : "#2563eb")
                    : (isDark ? "#94a3b8" : "#475569"),
                  borderRadius: "6px",
                  transition: "all 0.15s ease",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.color = isDark ? "#60a5fa" : "#2563eb";
                  e.currentTarget.style.background = "rgba(37, 99, 235, 0.16)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.color = showPassword
                    ? (isDark ? "#60a5fa" : "#2563eb")
                    : (isDark ? "#94a3b8" : "#475569");
                  e.currentTarget.style.background = showPassword ? "rgba(37, 99, 235, 0.12)" : "transparent";
                }}
              >
                {showPassword ? (
                  <svg
                    width="19"
                    height="19"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                    <line x1="1" y1="1" x2="23" y2="23" />
                  </svg>
                ) : (
                  <svg
                    width="19"
                    height="19"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                )}
              </button>
            </div>
          </div>

          {mode === "forgot" && (
            <label htmlFor="confirmPassword" style={{ ...styles.label, color: isDark ? "#f1f5f9" : "#0d2137" }}>
              Confirm new password
              <div style={{ position: "relative", width: "100%" }}>
                <input
                  id="confirmPassword"
                  name="confirmPassword"
                  style={{
                    ...styles.input,
                    background: isDark ? "#172235" : "#fff",
                    color: isDark ? "#f1f5f9" : "#0d2137",
                    borderColor: isDark ? "#283a54" : "#e2e8f0",
                    paddingRight: "44px",
                  }}
                  type={showConfirmPassword ? "text" : "password"}
                  placeholder="Re-enter new password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  minLength={8}
                  maxLength={128}
                  autoComplete="new-password"
                  required
                />
                <button
                  type="button"
                  className="login-eye-btn"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  aria-label={showConfirmPassword ? "Hide password" : "Show password"}
                  title={showConfirmPassword ? "Hide password" : "Show password"}
                  tabIndex={-1}
                  style={{
                    position: "absolute",
                    right: "8px",
                    top: "50%",
                    transform: "translateY(-50%)",
                    background: showConfirmPassword ? "rgba(37, 99, 235, 0.12)" : "transparent",
                    border: "none",
                    padding: "6px",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: showConfirmPassword
                      ? (isDark ? "#60a5fa" : "#2563eb")
                      : (isDark ? "#94a3b8" : "#475569"),
                    borderRadius: "6px",
                    transition: "all 0.15s ease",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.color = isDark ? "#60a5fa" : "#2563eb";
                    e.currentTarget.style.background = "rgba(37, 99, 235, 0.16)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.color = showConfirmPassword
                      ? (isDark ? "#60a5fa" : "#2563eb")
                      : (isDark ? "#94a3b8" : "#475569");
                    e.currentTarget.style.background = showConfirmPassword ? "rgba(37, 99, 235, 0.12)" : "transparent";
                  }}
                >
                  {showConfirmPassword ? (
                    <svg
                      width="19"
                      height="19"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                      <line x1="1" y1="1" x2="23" y2="23" />
                    </svg>
                  ) : (
                    <svg
                      width="19"
                      height="19"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  )}
                </button>
              </div>
            </label>
          )}

          {mode === "login" && (
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                fontSize: "13px",
                cursor: "pointer",
                color: isDark ? "#94a3b8" : "#475569",
                userSelect: "none",
                margin: "4px 0",
              }}
            >
              <input
                type="checkbox"
                name="remember"
                id="remember"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                style={{
                  width: "16px",
                  height: "16px",
                  accentColor: "#2563eb",
                  cursor: "pointer",
                }}
              />
              Remember me on this device
            </label>
          )}

          {error && (
            <div role="alert" style={{
              ...styles.error,
              background: isDark ? "#381515" : "#fef2f2",
              borderColor: isDark ? "#5c2020" : "#fecaca",
              color: isDark ? "#f87171" : "#dc2626",
            }}>
              {error}
            </div>
          )}

          <button
            type="submit"
            className="login-submit-btn"
            disabled={loading || demoLoading}
            style={{
              ...styles.submit,
              background: isDark ? "#2563eb" : "#0c2340",
              opacity: loading || demoLoading ? 0.65 : 1,
            }}
          >
            {loading
              ? "Please wait..."
              : mode === "login"
                ? "Sign in"
                : mode === "register"
                ? "Create account"
                : "Reset Password"}
          </button>
        </form>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "12px",
            margin: "20px 0 16px",
            color: isDark ? "#64748b" : "#94a3b8",
            fontSize: "12px",
            fontWeight: 500,
          }}
        >
          <span style={{ flex: 1, height: "1px", background: isDark ? "#24344d" : "#e2e8f0" }} />
          <span>or explore instantly</span>
          <span style={{ flex: 1, height: "1px", background: isDark ? "#24344d" : "#e2e8f0" }} />
        </div>

        <button
          type="button"
          className="login-demo-btn"
          disabled={loading || demoLoading}
          onClick={() => {
            void handleDemoLogin();
          }}
          style={{
            width: "100%",
            padding: "12px 16px",
            borderRadius: "10px",
            border: `1.5px solid ${isDark ? "#2563eb" : "#0c2340"}`,
            background: isDark ? "rgba(37, 99, 235, 0.14)" : "rgba(12, 35, 64, 0.05)",
            color: isDark ? "#93c5fd" : "#0c2340",
            fontSize: "14px",
            fontWeight: 600,
            cursor: loading || demoLoading ? "not-allowed" : "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: "8px",
            transition: "all 0.16s ease",
            opacity: loading || demoLoading ? 0.65 : 1,
          }}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <polygon points="5 3 19 12 5 21 5 3" />
          </svg>
          <span>{demoLoading ? "Starting Live Demo..." : "Try Live Demo"}</span>
        </button>
        <p
          style={{
            textAlign: "center",
            fontSize: "12px",
            marginTop: "8px",
            marginBottom: 0,
            color: isDark ? "#94a3b8" : "#64748b",
          }}
        >
          Instant sandbox with sample documents — no signup required.
        </p>

        <p className="login-footer" style={{ ...styles.footer, color: isDark ? "#64748b" : "#92979c" }}>
          Your account and documents are private to you.
        </p>
      </section>
    </main>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    minHeight: "100dvh",
    display: "grid",
    placeItems: "center",
    padding: "24px",
    position: "relative",
    fontFamily: "'Plus Jakarta Sans', -apple-system, sans-serif",
    transition: "background-color 0.2s ease, color 0.2s ease",
  },
  cardTopRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: "16px",
  },
  themeBtn: {
    width: "38px",
    height: "38px",
    borderRadius: "50%",
    border: "1px solid",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
    boxShadow: "0 2px 8px rgba(0, 0, 0, 0.06)",
    transition: "all 0.15s ease",
    flexShrink: 0,
  },
  card: {
    width: "100%",
    maxWidth: "430px",
    padding: "36px",
    border: "1px solid",
    borderRadius: "20px",
    transition: "background-color 0.2s ease, border-color 0.2s ease",
  },
  logo: {
    width: "50px",
    height: "50px",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: "14px",
    background: "#ffffff",
    border: "1.5px solid rgba(13, 33, 55, 0.12)",
    boxShadow: "0 4px 14px rgba(13, 33, 55, 0.08)",
    padding: "6px",
    flexShrink: 0,
  },
  brand: {
    fontSize: "24px",
    fontWeight: "600",
    margin: "0",
    letterSpacing: "-0.02em",
  },
  subtitle: {
    fontSize: "13px",
    marginTop: "7px",
    marginBottom: "28px",
  },
  tabs: {
    display: "flex",
    padding: "4px",
    borderRadius: "10px",
    marginBottom: "28px",
  },
  tab: {
    flex: 1,
    padding: "10px",
    border: "none",
    borderRadius: "8px",
    background: "transparent",
    cursor: "pointer",
    fontWeight: 500,
    fontSize: "13px",
    transition: "background-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), color 0.16s cubic-bezier(0.22, 1, 0.36, 1)",
  },
  heading: {
    fontSize: "22px",
    fontWeight: "600",
    margin: "0 0 7px",
  },
  description: {
    fontSize: "13px",
    lineHeight: 1.6,
    marginBottom: "25px",
  },
  form: {
    display: "grid",
    gap: "17px",
  },
  label: {
    display: "grid",
    gap: "8px",
    fontSize: "13px",
    fontWeight: 600,
  },
  input: {
    width: "100%",
    boxSizing: "border-box",
    padding: "13px 14px",
    border: "1px solid",
    borderRadius: "10px",
    outline: "none",
    fontSize: "14px",
    transition: "border-color 0.15s, background-color 0.15s",
  },
  error: {
    padding: "11px 13px",
    border: "1px solid",
    borderRadius: "8px",
    fontSize: "13px",
  },
  submit: {
    padding: "12px 16px",
    border: "none",
    borderRadius: "10px",
    color: "#ffffff",
    fontSize: "14px",
    fontWeight: 500,
    cursor: "pointer",
    marginTop: "4px",
    boxShadow: "0 2px 6px rgba(12, 35, 64, 0.14)",
    transition: "opacity 0.16s cubic-bezier(0.22, 1, 0.36, 1), transform 0.16s cubic-bezier(0.22, 1, 0.36, 1)",
  },
  footer: {
    textAlign: "center",
    fontSize: "11px",
    marginTop: "25px",
  },
};
