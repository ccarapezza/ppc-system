'use client';

// Lo que ve el usuario cuando la sesión necesita atención:
//  - venció de verdad, o entró a una página propia sin sesión: lo lleva al
//    ingreso y lo devuelve a la misma pantalla;
//  - no hay red para renovarla: avisa y sigue reintentando.
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession } from '@/contexts/SessionContext';
import { hasAuthParams } from '@/lib/auth';
import { allowAutoRedirect } from '@/lib/session-core';

// Páginas que no se pueden ver sin sesión
const isProtected = (pathname: string | null) => pathname === '/devices' || pathname?.startsWith('/devices/') === true;

const REDIRECTS_KEY = 'ppc.sesion.redirecciones';
// Un instante para que se lea el aviso antes de salir de la página
const EXPIRED_NOTICE_MS = 1500;

function readRedirects(): unknown {
  try {
    return JSON.parse(window.sessionStorage.getItem(REDIRECTS_KEY) ?? '[]');
  } catch {
    return [];
  }
}

function writeRedirects(stamps: number[]) {
  try {
    window.sessionStorage.setItem(REDIRECTS_KEY, JSON.stringify(stamps));
  } catch { /* sin almacenamiento: queda sin tope, pero funciona */ }
}

export function SessionGate() {
  const { status, loginError, login, renew } = useSession();
  const pathname = usePathname();
  const guarded = isProtected(pathname);
  const needsLogin = guarded && (status === 'expired' || status === 'anonymous');
  const failed = guarded && loginError !== null && status !== 'ok' && status !== 'recovering';

  // El ingreso se abre solo; queda sólo el botón si se llegó al tope de
  // redirecciones automáticas o si no se pudo abrir
  const [manual, setManual] = useState(false);
  // Ya se abrió el ingreso por esta vez: no abrirlo dos veces
  const started = useRef(false);

  const goLogin = useCallback(async (replace: boolean) => {
    started.current = true;
    await login({ returnTo: window.location.pathname + window.location.search, replace });
    // Si la página sigue acá es que no se pudo abrir el ingreso, o que se
    // volvió de Keycloak con «atrás»: queda el botón
    setManual(true);
  }, [login]);

  useEffect(() => {
    if (!needsLogin) {
      started.current = false;
      setManual(false);
      return;
    }
    if (failed) return;
    const attempt = () => {
      if (started.current || document.visibilityState !== 'visible' || hasAuthParams()) return;
      const { allowed, next } = allowAutoRedirect(readRedirects(), Date.now());
      if (!allowed) {
        started.current = true;
        setManual(true);
        return;
      }
      writeRedirects(next);
      void goLogin(true);
    };
    const timer = setTimeout(attempt, status === 'expired' ? EXPIRED_NOTICE_MS : 0);
    // Si venció con la pestaña en segundo plano, se redirige al volver
    document.addEventListener('visibilitychange', attempt);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', attempt);
    };
  }, [needsLogin, failed, status, goLogin]);

  if (needsLogin || failed) {
    const title = failed
      ? 'No se pudo completar el ingreso'
      : status === 'expired' ? 'Tu sesión venció' : 'Ingresá para ver tus placas';
    const body = failed
      ? loginError
      : status === 'expired'
        ? 'Pasó mucho tiempo desde tu último ingreso. Entrá de nuevo y volvés a esta misma pantalla.'
        : 'Esta página es de tu cuenta. Entrá y volvés a esta misma pantalla.';
    const automatic = !failed && !manual;

    return (
      <div className="fixed inset-0 z-[70] flex items-end justify-center p-3 sm:items-center sm:p-4">
        <div className="dialog-backdrop absolute inset-0 bg-paper/85 backdrop-blur-sm" aria-hidden />
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="session-title"
          aria-describedby="session-body"
          className="dialog-panel relative w-full max-w-[420px] rounded-2xl border border-line bg-white p-6 shadow-[0_24px_60px_-20px_rgb(12_27_38/0.5)] sm:p-7"
        >
          <h2 id="session-title" className="display text-[26px]">{title}</h2>
          <p id="session-body" className="mt-2 text-[15px] leading-relaxed text-ink-soft">{body}</p>
          {automatic && (
            <p className="mt-4 flex items-center gap-3 text-[15px] font-medium" role="status">
              <span className="size-4 animate-spin rounded-full border-2 border-line border-t-cobalt motion-reduce:animate-none" aria-hidden />
              Abriendo el ingreso…
            </p>
          )}
          <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
            <button type="button" onClick={() => goLogin(false)} className="btn btn-primary">
              {failed ? 'Probar de nuevo' : 'Ingresar ahora'}
            </button>
            <Link href="/" className="text-sm font-semibold text-cobalt underline-offset-4 hover:underline">
              Ir al inicio
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (status === 'recovering') {
    return (
      <div
        role="status"
        className="toast fixed inset-x-0 bottom-6 z-[70] mx-auto flex w-fit max-w-[calc(100%-2rem)] items-center gap-3 rounded-xl bg-ink px-4 py-3 text-[15px] text-white shadow-lg"
      >
        <span className="size-2.5 shrink-0 animate-pulse rounded-full bg-signal motion-reduce:animate-none" aria-hidden />
        <span>Sin conexión. Reintentando…</span>
        <button
          type="button"
          onClick={() => void renew(true)}
          className="rounded-md px-2 py-1 text-[14px] font-semibold text-signal underline-offset-4 hover:underline"
        >
          Reintentar
        </button>
      </div>
    );
  }

  return null;
}
