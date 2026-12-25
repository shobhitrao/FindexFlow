"use client";

import { createContext, useCallback, useContext, useRef, useState } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { LoginModal } from "../components/LoginModal";
import type { ModalAuthUser } from "../components/LoginModal";

type AuthModalOptions = {
  mode?: "login" | "register";
  reason?: string;
  onSuccess?: () => void;
};

type AuthContextValue = {
  user: ModalAuthUser | null;
  setUser: Dispatch<SetStateAction<ModalAuthUser | null>>;
  isAuthenticated: boolean;
  isGuest: boolean;
  openLoginModal: (options?: AuthModalOptions) => void;
  closeLoginModal: () => void;
  requireAuth: (reason: string, action: () => void) => boolean;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
  children,
  apiBase,
  theme,
  onAuthComplete,
}: {
  children: ReactNode;
  apiBase: string;
  theme: "light" | "dark";
  onAuthComplete?: (user: ModalAuthUser, pendingAction?: (() => void) | null) => void;
}) {
  const [user, setUser] = useState<ModalAuthUser | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<"login" | "register">("login");
  const [modalReason, setModalReason] = useState("");
  const pendingActionRef = useRef<(() => void) | null>(null);

  const openLoginModal = useCallback((options?: AuthModalOptions) => {
    setModalMode(options?.mode || "login");
    setModalReason(
      options?.reason ||
        "Create a free account or sign in to use this feature and save your work."
    );
    pendingActionRef.current = options?.onSuccess || null;
    setModalOpen(true);
  }, []);

  const closeLoginModal = useCallback(() => {
    setModalOpen(false);
    pendingActionRef.current = null;
  }, []);

  const requireAuth = useCallback(
    (reason: string, action: () => void): boolean => {
      if (user) {
        action();
        return true;
      }
      openLoginModal({ mode: "login", reason, onSuccess: action });
      return false;
    },
    [user, openLoginModal]
  );

  function handleAuthenticated(authedUser: ModalAuthUser) {
    setUser(authedUser);
    setModalOpen(false);
    const pending = pendingActionRef.current;
    pendingActionRef.current = null;
    if (onAuthComplete) {
      onAuthComplete(authedUser, pending);
    } else if (pending) {
      pending();
    }
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        setUser,
        isAuthenticated: Boolean(user),
        isGuest: !user,
        openLoginModal,
        closeLoginModal,
        requireAuth,
      }}
    >
      {children}
      <LoginModal
        isOpen={modalOpen}
        initialMode={modalMode}
        reason={modalReason}
        apiBase={apiBase}
        theme={theme}
        onClose={closeLoginModal}
        onAuthenticated={handleAuthenticated}
      />
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider.");
  }
  return ctx;
}

export function useRequireAuth() {
  const { requireAuth, isAuthenticated, isGuest, openLoginModal } = useAuth();
  return { requireAuth, isAuthenticated, isGuest, openLoginModal };
}

export function ProtectedAction({
  reason,
  onAction,
  children,
}: {
  reason: string;
  onAction: () => void;
  children: (trigger: () => void) => ReactNode;
}) {
  const { requireAuth } = useAuth();
  return <>{children(() => requireAuth(reason, onAction))}</>;
}
