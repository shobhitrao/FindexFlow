/**
 * FindexFlow - Shared Demo Session Launcher
 */

export const API_BASE = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"
).replace(/\/$/, "");

export async function startDemoSession(signal?: AbortSignal): Promise<void> {
  const response = await fetch(API_BASE + "/api/auth/demo", {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
    },
    cache: "no-store",
    signal,
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      typeof data.detail === "string"
        ? data.detail
        : "Unable to start live demo. Please try again."
    );
  }

  if (typeof window !== "undefined") {
    localStorage.removeItem("findexflow_docs_cache");
    localStorage.removeItem("findexflow_convs_cache");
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
  }

  window.location.replace("/");
}
