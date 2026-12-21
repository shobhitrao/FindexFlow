"use client";

import { useCallback, useEffect, useState } from "react";
import { startDemoSession } from "../demoAuth";

export default function DemoEntryPage() {
  const [error, setError] = useState("");
  const [slowLoad, setSlowLoad] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const launchDemo = useCallback(async (signal?: AbortSignal) => {
    setError("");
    try {
      await startDemoSession(signal);
    } catch (err) {
      if (signal?.aborted) return;
      setError(
        err instanceof Error
          ? err.message
          : "Unable to connect to the workspace server. Please try again."
      );
    }
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const savedTheme = localStorage.getItem("findexflow_theme");
      if (savedTheme === "dark" || savedTheme === "light") {
        document.documentElement.setAttribute("data-theme", savedTheme);
      } else if (
        window.matchMedia &&
        window.matchMedia("(prefers-color-scheme: dark)").matches
      ) {
        document.documentElement.setAttribute("data-theme", "dark");
      }
    }

    const controller = new AbortController();
    const slowTimer = window.setTimeout(() => setSlowLoad(true), 2400);

    void launchDemo(controller.signal).finally(() => {
      window.clearTimeout(slowTimer);
    });

    return () => {
      controller.abort();
      window.clearTimeout(slowTimer);
    };
  }, [attempt, launchDemo]);

  if (error) {
    return (
      <div
        style={{
          minHeight: "100dvh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
          background: "var(--bg-page)",
        }}
      >
        <div
          style={{
            maxWidth: 420,
            width: "100%",
            background: "var(--bg-card)",
            padding: 28,
            borderRadius: 18,
            border: "1px solid var(--border-card)",
            boxShadow: "var(--shadow-md)",
            textAlign: "center",
          }}
        >
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: 14,
              background: "#ffffff",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              margin: "0 auto 12px",
              boxShadow: "0 4px 14px rgba(0, 0, 0, 0.12)",
              border: "1.5px solid rgba(13, 33, 55, 0.12)",
              padding: 6,
            }}
          >
            <img
              src="/logo.png"
              alt="FindexFlow"
              style={{ width: "100%", height: "100%", objectFit: "contain" }}
            />
          </div>
          <h2 style={{ fontSize: 19, fontWeight: 600, color: "var(--navy-dark)" }}>
            FindexFlow Live Demo
          </h2>
          <p
            style={{
              color: "#dc2626",
              fontSize: 13,
              margin: "12px 0 18px",
              lineHeight: 1.5,
            }}
          >
            {error}
          </p>
          <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn-primary"
              onClick={() => setAttempt((prev) => prev + 1)}
            >
              Retry Live Demo
            </button>
            <a
              href="/login"
              className="btn-secondary"
              style={{ textDecoration: "none" }}
            >
              Go to Login
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="splash-screen">
      <div className="splash-stage">
        <div className="splash-logo-stage" aria-hidden="true">
          <div className="splash-glow" />
          <div className="splash-ring" />
          <div className="splash-logo-card">
            <img src="/logo.png" alt="FindexFlow" />
          </div>
        </div>
        <h2 className="splash-brand">FindexFlow</h2>
        <div className="splash-progress-track" aria-hidden="true">
          <div className="splash-progress-bar" />
        </div>
        <p className="splash-status">
          {slowLoad
            ? "Waking up server & seeding sample documents"
            : "Preparing your live demo workspace"}
          <span className="splash-dots" aria-hidden="true">
            <span>.</span>
            <span>.</span>
            <span>.</span>
          </span>
        </p>
      </div>
    </div>
  );
}
