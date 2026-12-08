'use client';

// Sesión del usuario en el portal.
//
// Quien necesita hablar con la nube pide el token con getToken(): si al token
// le queda poca vida se renueva antes de entregarlo, con una sola renovación
// a la vez. Si la renovación falla por la red se reintenta (con espera
// creciente, y enseguida al volver la pestaña o la conexión); sólo cuando
// Keycloak dice que la sesión ya no existe pasa a "expired", y ahí
// components/SessionGate.tsx lleva al ingreso.
//
//   loading     todavía no se sabe
//   anonymous   no hay sesión
//   ok          hay sesión
//   recovering  hay sesión, pero el token venció y no se pudo renovar (sin red)
//   expired     la sesión terminó: hay que ingresar de nuevo
import React, {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, ReactNode,
} from 'react';
import type { User } from 'oidc-client-ts';
import { USER_STORAGE_PREFIX, getUserManager, hasAuthParams } from '@/lib/auth';
import { INVITATION_PATH, INVITATION_TOKEN_KEY, backoffMs, classifyRenewError, sanitizeReturnTo, secondsLeft } from '@/lib/session-core';

export type SessionStatus = 'loading' | 'anonymous' | 'ok' | 'recovering' | 'expired';

export interface SessionUser {
  sub: string;
  name?: string;
  email?: string;
}

export interface LoginOptions {
  // Abre directo el registro de Keycloak
  create?: boolean;
  // Adónde volver después de ingresar (por defecto, /devices)
  returnTo?: string;
  // Reemplaza la página actual en el historial (redirecciones automáticas)
  replace?: boolean;
  // Email con el que la pantalla de Keycloak llega cargada
  loginHint?: string;
  // Pide la clave aunque la sesión de Keycloak siga viva (así Keycloak vuelve a
  // revisar la cuenta: por ejemplo, si le falta confirmar el email)
  reauth?: boolean;
}

export interface LogoutOptions {
  // Página propia a la que volver después de salir (por defecto, el inicio)
  returnTo?: string;
}

interface SessionContextType {
  status: SessionStatus;
  user: SessionUser | null;
  // El ingreso no se pudo completar o abrir
  loginError: string | null;
  // Token vigente, o null si no hay sesión utilizable ahora
  getToken: () => Promise<string | null>;
  // Renueva el token. force: aunque parezca vigente y sin esperar el reintento
  renew: (force?: boolean) => Promise<boolean>;
  login: (options?: LoginOptions) => Promise<void>;
  logout: (options?: LogoutOptions) => Promise<void>;
}

const SessionContext = createContext<SessionContextType | null>(null);

// Con menos vida que esto el token se renueva antes de usarlo
const FRESH_SECONDS = 15;
// Mientras no hay red, cada cuánto se mira si ya se puede renovar
const RECOVERY_TICK_MS = 5000;

// El regreso del ingreso se procesa una sola vez, aunque React monte dos
// veces el proveedor en desarrollo: el código de Keycloak es de un solo uso
let bootPromise: Promise<{ user: User | null; error: string | null }> | null = null;

// Keycloak devuelve siempre a /devices (después de ingresar) o al inicio
// (después de salir). Para seguir en otra página propia hay que ir hasta ella:
// es otra ruta, no alcanza con cambiar la dirección. La promesa no se resuelve:
// la página se está yendo, y mientras tanto la sesión queda en "cargando".
function goTo(path: string): Promise<never> {
  window.location.replace(path);
  return new Promise<never>(() => undefined);
}

// Adónde volver después de salir: lo deja logout() justo antes de irse a Keycloak
const AFTER_LOGOUT_KEY = 'ppc.sesion.despues-de-salir';

function takeAfterLogout(): string | null {
  try {
    const path = sanitizeReturnTo(window.sessionStorage.getItem(AFTER_LOGOUT_KEY));
    window.sessionStorage.removeItem(AFTER_LOGOUT_KEY);
    return path;
  } catch {
    return null;
  }
}

function boot() {
  bootPromise ??= (async () => {
    const manager = getUserManager();
    let error: string | null = null;
    if (hasAuthParams()) {
      const here = window.location.pathname;
      try {
        const signedIn = await manager.signinCallback();
        const state = signedIn?.state as { returnTo?: unknown } | undefined;
        const returnTo = sanitizeReturnTo(state?.returnTo) ?? here;
        if (returnTo.split('?')[0] !== here) return goTo(returnTo);
        window.history.replaceState(null, '', returnTo);
      } catch (err) {
        console.error('[sesión] No se pudo completar el ingreso:', err);
        error = 'Algo falló al volver del ingreso. Probá de nuevo.';
        window.history.replaceState(null, '', here);
      }
    }
    const user = await manager.getUser();
    if (window.location.pathname === '/') {
      const after = takeAfterLogout();
      if (after && !user) return goTo(after);
    }
    return { user, error };
  })();
  return bootPromise;
}

const toSessionUser = (user: User): SessionUser => ({
  sub: user.profile.sub,
  name: user.profile.given_name ?? user.profile.name ?? user.profile.email,
  email: user.profile.email,
});

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatusState] = useState<SessionStatus>('loading');
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);

  const statusRef = useRef<SessionStatus>('loading');
  const inFlight = useRef<Promise<boolean> | null>(null);
  const failures = useRef(0);
  const nextAttemptAt = useRef(0);
  // Saliendo: la página está por irse a Keycloak, no hay que reaccionar a que
  // desaparezca el usuario
  const leaving = useRef(false);

  const setStatus = useCallback((next: SessionStatus) => {
    if (leaving.current || statusRef.current === next) return;
    statusRef.current = next;
    setStatusState(next);
  }, []);

  const adopt = useCallback((stored: User) => {
    setUser((prev) => {
      const next = toSessionUser(stored);
      return prev && prev.sub === next.sub && prev.name === next.name && prev.email === next.email ? prev : next;
    });
  }, []);

  const doRenew = useCallback(async (force: boolean): Promise<boolean> => {
    const manager = getUserManager();
    const stored = await manager.getUser();
    if (!stored) {
      setUser(null);
      setStatus(statusRef.current === 'expired' ? 'expired' : 'anonymous');
      return false;
    }
    // Otra pestaña pudo haberlo renovado recién
    if (!force && secondsLeft(stored.expires_at, Date.now()) > FRESH_SECONDS) {
      adopt(stored);
      setStatus('ok');
      return true;
    }
    if (!stored.refresh_token) {
      await manager.removeUser().catch(() => undefined);
      setStatus('expired');
      return false;
    }
    try {
      const renewed = await manager.signinSilent();
      if (!renewed) throw new Error('La renovación no devolvió un usuario');
      failures.current = 0;
      nextAttemptAt.current = 0;
      adopt(renewed);
      setStatus('ok');
      return true;
    } catch (err) {
      if (classifyRenewError(err) === 'expired') {
        await manager.removeUser().catch(() => undefined);
        setStatus('expired');
        return false;
      }
      failures.current += 1;
      nextAttemptAt.current = Date.now() + backoffMs(failures.current);
      console.warn(`[sesión] No se pudo renovar el token (intento ${failures.current}):`, err);
      adopt(stored);
      setStatus(secondsLeft(stored.expires_at, Date.now()) > 0 ? 'ok' : 'recovering');
      return false;
    }
  }, [adopt, setStatus]);

  const renew = useCallback((force = false): Promise<boolean> => {
    if (typeof window === 'undefined' || leaving.current) return Promise.resolve(false);
    if (inFlight.current) return inFlight.current;
    if (!force && Date.now() < nextAttemptAt.current) return Promise.resolve(false);
    const attempt = doRenew(force).finally(() => {
      inFlight.current = null;
    });
    inFlight.current = attempt;
    return attempt;
  }, [doRenew]);

  const getToken = useCallback(async (): Promise<string | null> => {
    if (typeof window === 'undefined' || leaving.current) return null;
    const manager = getUserManager();
    const stored = await manager.getUser();
    if (!stored) {
      setUser(null);
      setStatus(statusRef.current === 'expired' ? 'expired' : 'anonymous');
      return null;
    }
    if (secondsLeft(stored.expires_at, Date.now()) > FRESH_SECONDS) {
      adopt(stored);
      setStatus('ok');
      return stored.access_token;
    }
    if (await renew()) return (await manager.getUser())?.access_token ?? null;
    // No se pudo renovar ahora: el token sirve mientras le quede vida
    return secondsLeft(stored.expires_at, Date.now()) > 1 ? stored.access_token : null;
  }, [adopt, renew, setStatus]);

  // Arranque: procesar el regreso del ingreso y leer la sesión guardada. Con
  // un token vencido se intenta renovar antes de decidir que no hay sesión.
  useEffect(() => {
    let cancelled = false;
    boot().then(async ({ user: stored, error }) => {
      if (cancelled) return;
      if (error) setLoginError(error);
      if (!stored) {
        setStatus('anonymous');
        return;
      }
      adopt(stored);
      if (secondsLeft(stored.expires_at, Date.now()) > FRESH_SECONDS) setStatus('ok');
      else await renew(true);
    });
    return () => {
      cancelled = true;
    };
  }, [adopt, renew, setStatus]);

  // Al volver la pestaña, el foco o la conexión: reintentar ya. Es el caso
  // del celular que despierta con el token vencido.
  useEffect(() => {
    const wake = () => {
      if (document.visibilityState !== 'visible') return;
      nextAttemptAt.current = 0;
      if (statusRef.current === 'ok' || statusRef.current === 'recovering') void getToken();
    };
    // La página volvió de la caché del navegador (botón atrás desde Keycloak)
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      leaving.current = false;
      nextAttemptAt.current = 0;
      if (statusRef.current !== 'expired') void getToken();
    };
    // Otra pestaña ingresó, salió o renovó el token
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && !event.key.startsWith(USER_STORAGE_PREFIX)) return;
      if (statusRef.current !== 'loading' && statusRef.current !== 'expired') void getToken();
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    window.addEventListener('online', wake);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('storage', onStorage);
    return () => {
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('focus', wake);
      window.removeEventListener('online', wake);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('storage', onStorage);
    };
  }, [getToken]);

  // Sin red y con el token vencido: seguir probando aunque nadie pida el token
  useEffect(() => {
    if (status !== 'recovering') return;
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') void getToken();
    }, RECOVERY_TICK_MS);
    return () => clearInterval(id);
  }, [status, getToken]);

  const login = useCallback(async ({ create, returnTo, replace, loginHint, reauth }: LoginOptions = {}) => {
    setLoginError(null);
    try {
      await getUserManager().signinRedirect({
        state: { returnTo: sanitizeReturnTo(returnTo) ?? '/devices' },
        redirectMethod: replace ? 'replace' : 'assign',
        ...(create ? { prompt: 'create' } : reauth ? { prompt: 'login' } : {}),
        ...(loginHint ? { login_hint: loginHint } : {}),
      });
    } catch (err) {
      console.error('[sesión] No se pudo abrir el ingreso:', err);
      setLoginError('No se pudo abrir el ingreso. Revisá tu conexión y probá de nuevo.');
    }
  }, []);

  const logout = useCallback(async ({ returnTo }: LogoutOptions = {}) => {
    setStatus('loading');
    leaving.current = true;
    const after = sanitizeReturnTo(returnTo);
    try {
      if (after) window.sessionStorage.setItem(AFTER_LOGOUT_KEY, after);
      // El link de una invitación queda guardado sólo si se sale para entrar
      // con la cuenta invitada
      if (after !== INVITATION_PATH) window.localStorage.removeItem(INVITATION_TOKEN_KEY);
    } catch { /* sin almacenamiento: vuelve al inicio */ }
    try {
      await getUserManager().signoutRedirect();
    } catch (err) {
      console.error('[sesión] No se pudo cerrar la sesión en Keycloak:', err);
      await getUserManager().removeUser().catch(() => undefined);
      window.location.assign('/');
    }
  }, [setStatus]);

  const value = useMemo<SessionContextType>(
    () => ({ status, user, loginError, getToken, renew, login, logout }),
    [status, user, loginError, getToken, renew, login, logout],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextType {
  const context = useContext(SessionContext);
  if (!context) throw new Error('useSession debe usarse dentro de SessionProvider');
  return context;
}
