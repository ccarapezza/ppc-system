'use client';

import Link from 'next/link';
import { useSession } from '@/contexts/SessionContext';

interface AuthCtaProps {
  tone?: 'light' | 'dark';
}

// Botones de la landing. "Crear cuenta" abre directo el registro de
// Keycloak (prompt=create); los dos vuelven a /devices con la sesión.
export function AuthCta({ tone = 'light' }: AuthCtaProps) {
  const { status, loginError, login } = useSession();
  const dark = tone === 'dark';

  if (status === 'ok' || status === 'recovering') {
    return (
      <Link href="/devices" className={`btn ${dark ? 'btn-on-dark' : 'btn-primary'}`}>
        Ir a mis placas
        <span aria-hidden>→</span>
      </Link>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={() => login({ create: true })}
          className={`btn ${dark ? 'btn-on-dark' : 'btn-primary'}`}
        >
          Crear cuenta
        </button>
        <button
          onClick={() => login()}
          className={`btn ${dark ? 'btn-ghost-dark' : 'btn-secondary'}`}
        >
          Ingresar
        </button>
      </div>
      {loginError && !dark && (
        <p role="alert" className="text-sm text-danger">
          {loginError}
        </p>
      )}
    </div>
  );
}
