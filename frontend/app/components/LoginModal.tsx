"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";

export type ModalAuthUser = {
  id: string;
  email: string;
  display_name: string;
  role?: "user" | "demo";
  is_demo?: boolean;
  created_at?: string;
};

type LoginModalProps = {
  isOpen: boolean;
  initialMode?: "login" | "register";
  reason?: string;
  apiBase: string;
  theme: "light" | "dark";
  onClose: () => void;
  onAuthenticated: (user: ModalAuthUser, token: string) => void;
};

export function LoginModal({
  isOpen,
  initialMode = "login",
  reason,
  apiBase,
  theme,
  onClose,
  onAuthenticated,
}: LoginModalProps) {
  const [mode, setMode] = useState<"login" | "register">(initialMode);
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setError("");
      setPassword("");
    }
  }, [isOpen, initialMode]);

  useEffect(() => {
    if (!isOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isDark = theme === "dark";

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const endpoint =
        mode === "login" ? "/api/auth/login" : "/api/auth/register";
      const body =
        mode === "login"
          ? { email, password }
          : { email, password, display_name: displayName };

      const response = await fetch(apiBase + endpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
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

      const token = String(data.token || "");
      const user = data.user as ModalAuthUser;
      if (typeof window !== "undefined") {
        if (token) {
          localStorage.setItem("findexflow_token", token);
        }
        if (user) {
          try {
            localStorage.setItem("findexflow_user_cache", JSON.stringify(user));
          } catch {
            // Ignore storage quota errors
          }
        }
        localStorage.removeItem("findexflow_docs_cache");
        localStorage.removeItem("findexflow_convs_cache");
      }

      onAuthenticated(user, token);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to connect to server. Please try again."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="auth-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      data-theme={theme}
      onClick={onClose}
    >
      <div
        className={`auth-modal-card ${isDark ? "auth-modal-dark" : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="auth-modal-header">
          <div className="auth-modal-brand">
            <div className="auth-modal-logo">
              <img src="/logo.png" alt="FindexFlow" width={24} height={24} />
            </div>
            <div>
              <h2 id="auth-modal-title" className="auth-modal-title">
                {mode === "login" ? "Sign in to continue" : "Create your free account"}
              </h2>
              <p className="auth-modal-subtitle">
                {reason ||
                  "Create a free account or sign in to use this feature and save your work."}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="auth-modal-close"
            onClick={onClose}
            aria-label="Close sign in modal"
          >
            ✕
          </button>
        </div>

        <div className="auth-modal-tabs">
          <button
            type="button"
            className={`auth-modal-tab ${mode === "login" ? "active" : ""}`}
            onClick={() => {
              setMode("login");
              setError("");
            }}
          >
            Sign In
          </button>
          <button
            type="button"
            className={`auth-modal-tab ${mode === "register" ? "active" : ""}`}
            onClick={() => {
              setMode("register");
              setError("");
            }}
          >
            Create Account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="auth-modal-form">
          {mode === "register" && (
            <label className="auth-modal-label">
              Full name
              <input
                type="text"
                className="auth-modal-input"
                placeholder="Your name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
                minLength={1}
                maxLength={80}
                autoComplete="name"
              />
            </label>
          )}

          <label className="auth-modal-label">
            Email address
            <input
              type="email"
              className="auth-modal-input"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
            />
          </label>

          <label className="auth-modal-label">
            Password
            <div className="auth-modal-pw-wrap">
              <input
                type={showPassword ? "text" : "password"}
                className="auth-modal-input"
                placeholder={
                  mode === "register"
                    ? "At least 8 characters"
                    : "Enter your password"
                }
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={mode === "register" ? 8 : 1}
                maxLength={128}
                autoComplete={
                  mode === "register" ? "new-password" : "current-password"
                }
              />
              <button
                type="button"
                className="auth-modal-eye"
                onClick={() => setShowPassword((p) => !p)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                tabIndex={-1}
              >
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
          </label>

          {error && (
            <div role="alert" className="auth-modal-error">
              {error}
            </div>
          )}

          <button
            type="submit"
            className="auth-modal-submit"
            disabled={loading}
          >
            {loading
              ? "Please wait..."
              : mode === "login"
              ? "Sign In"
              : "Create Account"}
          </button>
        </form>

        <div className="auth-modal-footer">
          <button
            type="button"
            className="auth-modal-continue"
            onClick={onClose}
          >
            Continue Exploring
          </button>
        </div>
      </div>
    </div>
  );
}
