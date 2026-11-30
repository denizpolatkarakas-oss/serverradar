import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  ApiError,
  apiRequest,
  getAuthToken,
  setAuthToken,
  setUnauthorizedHandler,
} from '../lib/api.ts';
import type { UserProfile } from '../types/index.ts';

interface BootstrapStatus {
  needsAdminSetup: boolean;
  hasAdmin: boolean;
  supabaseConfigured: boolean;
  backendMode: 'local_sqlite' | 'supabase';
}

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  bootstrapStatus: BootstrapStatus;
  refreshBootstrap: () => Promise<void>;
  login: (email: string, password: string) => Promise<UserProfile>;
  register: (payload: {
    email: string;
    username: string;
    full_name: string;
    password: string;
    discord_tag?: string;
  }) => Promise<UserProfile>;
  bootstrapAdmin: (payload: {
    email: string;
    username: string;
    full_name: string;
    password: string;
  }) => Promise<UserProfile>;
  logout: () => void;
  updateLocalUser: (user: UserProfile) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [bootstrapStatus, setBootstrapStatus] = useState<BootstrapStatus>({
    needsAdminSetup: false,
    hasAdmin: true,
    supabaseConfigured: false,
    backendMode: 'local_sqlite',
  });

  const refreshBootstrap = useCallback(async () => {
    try {
      const status = await apiRequest<BootstrapStatus>('/api/auth/bootstrap-status', {
        cache: 'no-store',
      });
      const hasAdmin = Boolean(status.hasAdmin);
      setBootstrapStatus({
        needsAdminSetup: status.needsAdminSetup === true && !hasAdmin,
        hasAdmin,
        supabaseConfigured: Boolean(status.supabaseConfigured),
        backendMode: status.backendMode === 'supabase' ? 'supabase' : 'local_sqlite',
      });
    } catch {
      // Keep default state on transient failure
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthToken(null);
      setUser(null);
    });
    return () => {
      setUnauthorizedHandler(null);
    };
  }, []);

  useEffect(() => {
    let active = true;

    const initializeAuth = async () => {
      try {
        const token = getAuthToken();
        const mePromise = token
          ? apiRequest<{ user: UserProfile }>('/api/auth/me', { cache: 'no-store' })
              .then((res) => {
                if (active) setUser(res.user);
              })
              .catch((err) => {
                if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
                  setAuthToken(null);
                  if (active) setUser(null);
                }
              })
          : Promise.resolve();

        await Promise.all([refreshBootstrap(), mePromise]);
      } finally {
        if (active) setLoading(false);
      }
    };

    initializeAuth();
    return () => {
      active = false;
    };
  }, [refreshBootstrap]);

  const login = useCallback(async (email: string, password: string) => {
    const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setAuthToken(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const register = useCallback(
    async (payload: {
      email: string;
      username: string;
      full_name: string;
      password: string;
      discord_tag?: string;
    }) => {
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(res.token);
      setUser(res.user);
      return res.user;
    },
    []
  );

  const bootstrapAdmin = useCallback(
    async (payload: { email: string; username: string; full_name: string; password: string }) => {
      const res = await apiRequest<{ token: string; user: UserProfile }>(
        '/api/auth/bootstrap-admin',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
      setAuthToken(res.token);
      setUser(res.user);
      await refreshBootstrap();
      return res.user;
    },
    [refreshBootstrap]
  );

  const logout = useCallback(() => {
    setAuthToken(null);
    setUser(null);
  }, []);

  const updateLocalUser = useCallback((updated: UserProfile) => {
    setUser(updated);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        bootstrapStatus,
        refreshBootstrap,
        login,
        register,
        bootstrapAdmin,
        logout,
        updateLocalUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
