"use client";

import React, { createContext, useState, useContext, useEffect, useRef, useCallback, ReactNode } from 'react';
import { loginUser } from '@/actions/auth';
import { settingsStore, shopStore } from '@/lib/store';
import { clearLegacySimulationCookie, setUserSimulationActive } from '@/lib/simulation-guard';
import {
  WORKING_BRANCH_STORAGE_KEY,
  LAST_LOGIN_BANGKOK_DATE_KEY,
  getBangkokDateKey,
  doesUserRequireDailyRelogin,
  readStoredWorkingBranch,
  writeStoredWorkingBranch,
  clearStoredWorkingBranch,
} from '@/lib/daily-branch-session';

export interface User {
  id: string;
  email: string;
  name?: string;
  role: string;
  department?: string;
  isDepartmentHead?: boolean;
  permissions: string[];
  area?: string;
  branchId?: string | null;
  sessionToken?: string;
  rememberMe?: boolean;
  requiresDailyRelogin?: boolean;
}

export type LoginResult =
  | { status: 'authenticated'; user: User }
  | {
      status: 'otp_required';
      challengeId: string;
      maskedTelegram: string;
      expiresAt: string;
      trustDeviceDays: number;
    }
  | {
      status: 'link_required';
      challengeId: string;
      deepLinkUrl: string;
      botUsername: string;
      expiresAt: string;
    };

interface AuthContextType {
  user: User | null;
  realUser: User | null;
  simulatedUser: User | null;
  isSimulating: boolean;
  startSimulation: (targetUser: User, branchId?: string | null) => void;
  stopSimulation: () => void;
  setSimulatedWorkingBranchId: (branchId: string | null) => void;
  workingBranchId: string | null;
  setWorkingBranchId: (branchId: string) => void;
  clearWorkingBranch: () => void;
  login: (email: string, password?: string, rememberMe?: boolean) => Promise<LoginResult>;
  finalizeLoginSession: (rawUser: any, rememberMe?: boolean) => Promise<User>;
  logout: () => Promise<void> | void;
  isLoading: boolean;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  realUser: null,
  simulatedUser: null,
  isSimulating: false,
  startSimulation: () => {},
  stopSimulation: () => {},
  setSimulatedWorkingBranchId: () => {},
  workingBranchId: null,
  setWorkingBranchId: () => {},
  clearWorkingBranch: () => {},
  login: async () => ({
    status: 'authenticated',
    user: { id: '', email: '', role: 'admin', permissions: [] },
  }),
  finalizeLoginSession: async () => ({ id: '', email: '', role: 'admin', permissions: [] }),
  logout: () => {},
  isLoading: true,
});

const CURRENT_BUILD_TIME = process.env.NEXT_PUBLIC_BUILD_TIME || "";
const DEFAULT_TIMEOUT_MINUTES = 20;

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [simulatedUser, setSimulatedUser] = useState<User | null>(null);
  const [simulatedWorkingBranchId, setSimulatedWorkingBranchIdState] = useState<string | null>(null);
  const [workingBranchId, setWorkingBranchIdState] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const isLoggingOutRef = useRef(false);
  const userIdRef = useRef<string | null>(null);
  const isSimulatingRef = useRef(false);

  useEffect(() => {
    userIdRef.current = user?.id || null;
  }, [user?.id]);

  useEffect(() => {
    isSimulatingRef.current = Boolean(simulatedUser);
  }, [simulatedUser]);

  // Clear any legacy browser-wide simulation cookie once on mount (per-tab guard uses header)
  useEffect(() => {
    clearLegacySimulationCookie();
  }, []);

  const startSimulation = useCallback((targetUser: User, branchId?: string | null) => {
    const realRole = String(user?.role || '').toLowerCase();
    if (realRole !== 'admin' && realRole !== 'superadmin') return;
    setUserSimulationActive(true);
    setSimulatedUser(targetUser);
    setSimulatedWorkingBranchIdState(branchId ?? targetUser.branchId ?? null);
  }, [user?.role]);

  const stopSimulation = useCallback(() => {
    setUserSimulationActive(false);
    setSimulatedUser(null);
    setSimulatedWorkingBranchIdState(null);
  }, []);

  const setSimulatedWorkingBranchId = useCallback((branchId: string | null) => {
    setSimulatedWorkingBranchIdState(branchId);
  }, []);

  const setWorkingBranchId = useCallback((branchId: string) => {
    if (isSimulatingRef.current) {
      setSimulatedWorkingBranchIdState(branchId || null);
      return;
    }
    const uid = userIdRef.current;
    if (uid && branchId) {
      writeStoredWorkingBranch(uid, branchId);
      setWorkingBranchIdState(branchId);
    }
  }, []);

  const clearWorkingBranch = useCallback(() => {
    clearStoredWorkingBranch();
    setWorkingBranchIdState(null);
  }, []);

  const clearAuthStorage = useCallback(() => {
    localStorage.removeItem('authUser');
    localStorage.removeItem('lastLoginDate');
    localStorage.removeItem(LAST_LOGIN_BANGKOK_DATE_KEY);
    localStorage.removeItem('authRememberMe');
    localStorage.removeItem('authRememberExpiresAt');
    localStorage.removeItem('authBuildTime');
    localStorage.removeItem('lastActivityAt');
    localStorage.removeItem('rememberedPassword');
    clearStoredWorkingBranch();
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith('tls_alljobs_branches_')) {
          localStorage.removeItem(k);
        }
      }
    } catch {}
    if (typeof document !== 'undefined') {
      document.cookie = 'tls_user_id=; path=/; max-age=0; SameSite=Lax';
    }
    if (typeof window !== 'undefined' && 'caches' in window) {
      window.caches
        .keys()
        .then((keys) => {
          for (const key of keys) {
            if (key.startsWith('tls-')) {
              window.caches.delete(key).catch(() => {});
            }
          }
        })
        .catch(() => {});
    }
  }, []);

  const logout = useCallback(async () => {
    let currentUserId = '';
    try {
      const raw = localStorage.getItem('authUser');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.id) currentUserId = String(parsed.id);
      }
    } catch {}
    setUserSimulationActive(false);
    setSimulatedUser(null);
    setSimulatedWorkingBranchIdState(null);
    setUser(null);
    setWorkingBranchIdState(null);
    clearAuthStorage();
    const deleteUrl = currentUserId
      ? `/api/auth/login?userId=${encodeURIComponent(currentUserId)}`
      : '/api/auth/login';
    await fetch(deleteUrl, { method: 'DELETE', keepalive: true, credentials: 'same-origin' }).catch(() => {});
  }, [clearAuthStorage]);

  const forceLogoutWithReason = useCallback(async (reason: 'new_deploy' | 'timeout' | 'daily_reset') => {
    if (isLoggingOutRef.current) return;
    isLoggingOutRef.current = true;
    if (reason === 'daily_reset') {
      try {
        localStorage.removeItem('rememberedEmail');
        localStorage.removeItem('tls_remembered_cred_v2');
      } catch {}
    }
    await logout();
    if (typeof window !== 'undefined') {
      const currentPath = window.location.pathname;
      if (!currentPath.startsWith('/login') && !currentPath.startsWith('/portal')) {
        window.location.replace(`/login?reason=${reason}`);
      }
    }
  }, [logout]);

  // 1. Initial hydration from localStorage + build version & timeout check
  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/portal')) {
      setIsLoading(false);
      return;
    }
    const savedUser = localStorage.getItem('authUser');
    const lastLoginDate = localStorage.getItem('lastLoginDate');
    const savedBkkDate = localStorage.getItem(LAST_LOGIN_BANGKOK_DATE_KEY);
    const isRememberMe = localStorage.getItem('authRememberMe') === 'true';
    const rememberExpiresAt = Number(localStorage.getItem('authRememberExpiresAt') || '0');
    const savedBuildTime = localStorage.getItem('authBuildTime');
    const lastActivityStr = localStorage.getItem('lastActivityAt');
    const today = new Date().toDateString();
    const todayBkk = getBangkokDateKey();

    if (savedUser) {
      let parsed: User | null = null;
      try {
        parsed = JSON.parse(savedUser);
      } catch (e) {
        console.error("Failed to parse auth user", e);
        clearAuthStorage();
        setIsLoading(false);
        return;
      }

      const mustReloginDaily = doesUserRequireDailyRelogin(parsed, shopStore.getSnapshot());

      // Check 1: Session expiration
      // - Non-Admin, non-Rider users with access to any BKK branch MUST sign in fresh every Bangkok calendar day.
      // - Otherwise, if "Remember Me" is enabled, keep the user signed in across days/reopened tabs for up to 30 days.
      // - Otherwise, expire on a new calendar day.
      if (mustReloginDaily) {
        const isNewDay = !savedBkkDate || savedBkkDate !== todayBkk;
        if (isNewDay) {
          forceLogoutWithReason('daily_reset').finally(() => setIsLoading(false));
          return;
        }
      } else {
        const isExpired = isRememberMe
          ? rememberExpiresAt > 0 && Date.now() > rememberExpiresAt
          : lastLoginDate !== today;

        if (isExpired) {
          clearAuthStorage();
          fetch('/api/auth/login', { method: 'DELETE', keepalive: true, credentials: 'same-origin' }).catch(() => {});
          setUser(null);
          setWorkingBranchIdState(null);
          setIsLoading(false);
          return;
        }
      }

      // Check 2: Build version mismatch on page load (New deployment detected)
      if (CURRENT_BUILD_TIME && savedBuildTime && savedBuildTime !== CURRENT_BUILD_TIME) {
        if (isRememberMe) {
          // Keep remembered users signed in seamlessly across deployments
          localStorage.setItem('authBuildTime', CURRENT_BUILD_TIME);
        } else {
          forceLogoutWithReason('new_deploy').finally(() => setIsLoading(false));
          return;
        }
      }
      // If user had a legacy session before authBuildTime was introduced, stamp current build time
      if (CURRENT_BUILD_TIME && !savedBuildTime) {
        localStorage.setItem('authBuildTime', CURRENT_BUILD_TIME);
      }

      // Check 3: Idle timeout already exceeded while tab was closed/inactive
      // (Skipped when Remember Me is enabled so users aren't logged out every 20 minutes)
      if (!isRememberMe) {
        const configuredMinsStr =
          settingsStore.getSnapshot()?.sessionTimeoutMinutes ??
          localStorage.getItem('tls_session_timeout_mins') ??
          String(DEFAULT_TIMEOUT_MINUTES);
        const timeoutMins = Number(configuredMinsStr);
        const effectiveTimeoutMs = (!isNaN(timeoutMins) ? timeoutMins : DEFAULT_TIMEOUT_MINUTES) * 60 * 1000;

        if (effectiveTimeoutMs > 0 && lastActivityStr) {
          const lastActivity = Number(lastActivityStr);
          if (!isNaN(lastActivity) && Date.now() - lastActivity >= effectiveTimeoutMs) {
            forceLogoutWithReason('timeout').finally(() => setIsLoading(false));
            return;
          }
        }
      }

      try {
        // If this is a legacy session from before HMAC sessionToken was introduced, require a clean re-login
        if (!parsed || !parsed.sessionToken) {
          clearAuthStorage();
          setUser(null);
          setWorkingBranchIdState(null);
          setIsLoading(false);
          if (typeof window !== 'undefined') {
            const currentPath = window.location.pathname;
            if (!currentPath.startsWith('/login') && !currentPath.startsWith('/portal')) {
              window.location.replace('/login');
            }
          }
          return;
        }
        setUser(parsed);
        setWorkingBranchIdState(readStoredWorkingBranch(parsed.id));
        localStorage.setItem('lastActivityAt', String(Date.now()));
        if (!mustReloginDaily && !savedBkkDate && lastLoginDate === today) {
          localStorage.setItem(LAST_LOGIN_BANGKOK_DATE_KEY, todayBkk);
        }
        if (isRememberMe && !mustReloginDaily) {
          localStorage.setItem('lastLoginDate', today);
        }
        import('@/actions/auth').then(({ syncSessionCookieAction }) => {
          syncSessionCookieAction(parsed!.sessionToken!, isRememberMe, mustReloginDaily)
            .then((res) => {
              if (res && res.success === false && mustReloginDaily) {
                forceLogoutWithReason('daily_reset');
              }
            })
            .catch(() => {});
        }).catch(() => {});
        if (typeof document !== 'undefined') {
          document.cookie = 'tls_user_id=; path=/; max-age=0; SameSite=Lax';
        }
        const currentPath = typeof window !== 'undefined' ? window.location.pathname : '';
        if (currentPath !== '/' && !currentPath.startsWith('/login') && !currentPath.startsWith('/portal')) {
          import('@/lib/api').then(({ ensureDbLoaded, startRealtimeConnection }) => {
            ensureDbLoaded();
            startRealtimeConnection(false);
          }).catch(() => {});
        }
      } catch (e) {
        console.error("Failed to parse auth user", e);
        clearAuthStorage();
      }
    }
    setIsLoading(false);
  }, [clearAuthStorage, forceLogoutWithReason]);

  // 2. Active session monitoring: Idle Timeout + New Deployment Check
  useEffect(() => {
    if (!user) return;
    isLoggingOutRef.current = false;

    let lastRecorded = Date.now();
    if (!localStorage.getItem('lastActivityAt')) {
      localStorage.setItem('lastActivityAt', String(lastRecorded));
    }

    const updateActivity = () => {
      const now = Date.now();
      // Throttle localStorage writes to once every 5 seconds
      if (now - lastRecorded >= 5000) {
        lastRecorded = now;
        localStorage.setItem('lastActivityAt', String(now));
      }
    };

    const activityEvents = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'click'];
    activityEvents.forEach((evt) => window.addEventListener(evt, updateActivity, { passive: true }));

    // Sync logout, working branch, or activity across browser tabs
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'authUser' && !e.newValue) {
        setUser(null);
        setWorkingBranchIdState(null);
        if (
          typeof window !== 'undefined' &&
          !window.location.pathname.startsWith('/login') &&
          !window.location.pathname.startsWith('/portal')
        ) {
          window.location.replace('/login');
        }
      } else if (e.key === WORKING_BRANCH_STORAGE_KEY) {
        setWorkingBranchIdState(readStoredWorkingBranch(user.id));
      } else if (e.key === 'lastActivityAt' && e.newValue) {
        lastRecorded = Number(e.newValue) || Date.now();
      }
    };
    window.addEventListener('storage', handleStorageChange);

    const checkDailyReset = () => {
      const todayBkk = getBangkokDateKey();
      const savedBkkDate = localStorage.getItem(LAST_LOGIN_BANGKOK_DATE_KEY);
      const mustReloginDaily = doesUserRequireDailyRelogin(user, shopStore.getSnapshot());
      const isDifferentDay = !savedBkkDate || savedBkkDate !== todayBkk;
      if (mustReloginDaily && isDifferentDay) {
        forceLogoutWithReason('daily_reset');
        return true;
      }
      if (!readStoredWorkingBranch(user.id)) {
        setWorkingBranchIdState((prev) => (prev !== null ? null : prev));
      }
      return false;
    };

    const getTimeoutMs = () => {
      const sysSettings = settingsStore.getSnapshot();
      const fromStore = sysSettings?.sessionTimeoutMinutes;
      if (fromStore !== undefined && fromStore !== "") {
        localStorage.setItem('tls_session_timeout_mins', fromStore);
      }
      const raw = fromStore ?? localStorage.getItem('tls_session_timeout_mins') ?? String(DEFAULT_TIMEOUT_MINUTES);
      const parsed = Number(raw);
      const mins = !isNaN(parsed) && parsed >= 0 ? parsed : DEFAULT_TIMEOUT_MINUTES;
      return mins * 60 * 1000;
    };

    const checkIdleTimeout = () => {
      if (localStorage.getItem('authRememberMe') === 'true') {
        const expAt = Number(localStorage.getItem('authRememberExpiresAt') || '0');
        if (expAt > 0 && Date.now() > expAt) {
          forceLogoutWithReason('timeout');
          return true;
        }
        return false;
      }
      const timeoutMs = getTimeoutMs();
      if (timeoutMs <= 0) return false; // 0 = disabled
      const lastAct = Number(localStorage.getItem('lastActivityAt') || lastRecorded);
      if (Date.now() - lastAct >= timeoutMs) {
        forceLogoutWithReason('timeout');
        return true;
      }
      return false;
    };

    const checkDeployVersion = async () => {
      try {
        const res = await fetch('/api/version', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        const serverBuildTime = data?.buildTime;
        if (!serverBuildTime) return;

        if (CURRENT_BUILD_TIME && CURRENT_BUILD_TIME !== 'dev-local' && serverBuildTime !== CURRENT_BUILD_TIME) {
          (window as any).__tlsVersionOutdated = true;
          window.dispatchEvent(
            new CustomEvent('tls:version-outdated', {
              detail: { clientBuildTime: CURRENT_BUILD_TIME, serverBuildTime },
            })
          );
        }

        const savedBuildTime = localStorage.getItem('authBuildTime') || CURRENT_BUILD_TIME;
        if (savedBuildTime && serverBuildTime !== savedBuildTime) {
          if (localStorage.getItem('authRememberMe') === 'true') {
            localStorage.setItem('authBuildTime', serverBuildTime);
          } else {
            await forceLogoutWithReason('new_deploy');
          }
        } else if (!localStorage.getItem('authBuildTime')) {
          localStorage.setItem('authBuildTime', serverBuildTime);
        }
      } catch {
        // Ignore transient network errors
      }
    };

    // Run immediate daily-reset and version checks on mount
    if (checkDailyReset()) {
      return () => {
        activityEvents.forEach((evt) => window.removeEventListener(evt, updateActivity));
        window.removeEventListener('storage', handleStorageChange);
      };
    }
    checkDeployVersion();

    const unsubscribeShops = shopStore.subscribe(() => {
      checkDailyReset();
    });

    let tick = 0;
    const interval = setInterval(() => {
      if (checkDailyReset()) return;
      if (checkIdleTimeout()) return;
      tick++;
      // Check server deployment version every 30s (every 2 ticks of 15s)
      if (tick % 2 === 0 && document.visibilityState !== 'hidden') {
        checkDeployVersion();
      }
    }, 15000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (!checkDailyReset() && !checkIdleTimeout()) {
          checkDeployVersion();
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      unsubscribeShops();
      activityEvents.forEach((evt) => window.removeEventListener(evt, updateActivity));
      window.removeEventListener('storage', handleStorageChange);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      clearInterval(interval);
    };
  }, [user, forceLogoutWithReason]);

  const finalizeLoginSession = useCallback(async (rawUser: any, rememberMe?: boolean): Promise<User> => {
    const isRememberMe = Boolean(rememberMe);
    const userData: User = { ...rawUser, rememberMe: isRememberMe };

    let buildTimeToSave = CURRENT_BUILD_TIME;
    try {
      const versionPromise = fetch('/api/version', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      const verData = await Promise.race([
        versionPromise,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 250)),
      ]);
      if (verData?.buildTime) {
        buildTimeToSave = verData.buildTime;
      } else {
        versionPromise.then((d) => {
          if (d?.buildTime) localStorage.setItem('authBuildTime', d.buildTime);
        });
      }
    } catch {}

    isLoggingOutRef.current = false;
    setUserSimulationActive(false);
    setSimulatedUser(null);
    setSimulatedWorkingBranchIdState(null);
    clearStoredWorkingBranch();
    setWorkingBranchIdState(null);
    setUser(userData);
    localStorage.removeItem('rememberedPassword');
    localStorage.setItem('authUser', JSON.stringify(userData));
    localStorage.setItem('lastLoginDate', new Date().toDateString());
    localStorage.setItem(LAST_LOGIN_BANGKOK_DATE_KEY, getBangkokDateKey());
    localStorage.setItem('lastActivityAt', String(Date.now()));
    if (isRememberMe) {
      localStorage.setItem('authRememberMe', 'true');
      localStorage.setItem('authRememberExpiresAt', String(Date.now() + 30 * 24 * 60 * 60 * 1000));
    } else {
      localStorage.removeItem('authRememberMe');
      localStorage.removeItem('authRememberExpiresAt');
    }
    if (buildTimeToSave) {
      localStorage.setItem('authBuildTime', buildTimeToSave);
    }
    if (typeof document !== 'undefined') {
      document.cookie = 'tls_user_id=; path=/; max-age=0; SameSite=Lax';
    }

    import('@/lib/api')
      .then(({ ensureDbLoaded, startRealtimeConnection }) => {
        ensureDbLoaded();
        startRealtimeConnection(false);
      })
      .catch(() => {});

    return userData;
  }, []);

  const login = async (email: string, password?: string, rememberMe?: boolean): Promise<LoginResult> => {
    const isRememberMe = Boolean(rememberMe);
    let response: any = null;

    try {
      const apiRes = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, rememberMe: isRememberMe }),
      });
      response = await apiRes.json();
    } catch {
      response = await loginUser(email, password, isRememberMe);
    }

    if (response?.requires2FA && response?.challengeId) {
      return {
        status: 'otp_required',
        challengeId: response.challengeId,
        maskedTelegram: response.maskedTelegram || 'Telegram',
        expiresAt: response.expiresAt,
        trustDeviceDays: Number(response.trustDeviceDays ?? 30),
      };
    }

    if (response?.requiresTelegramLink && response?.challengeId) {
      return {
        status: 'link_required',
        challengeId: response.challengeId,
        deepLinkUrl: response.deepLinkUrl,
        botUsername: response.botUsername,
        expiresAt: response.expiresAt,
      };
    }

    if (!response || !response.success || !response.user) {
      throw new Error(response?.error || "Invalid email or password");
    }

    const userData = await finalizeLoginSession(response.user, isRememberMe);
    return { status: 'authenticated', user: userData };
  };

  return (
    <AuthContext.Provider
      value={{
        user: simulatedUser ?? user,
        realUser: user,
        simulatedUser,
        isSimulating: Boolean(simulatedUser),
        startSimulation,
        stopSimulation,
        setSimulatedWorkingBranchId,
        workingBranchId: simulatedUser ? simulatedWorkingBranchId : workingBranchId,
        setWorkingBranchId,
        clearWorkingBranch,
        login,
        finalizeLoginSession,
        logout,
        isLoading,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
