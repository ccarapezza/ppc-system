'use client';

import Link from 'next/link';
import { useAuth } from 'react-oidc-context';

interface AuthCtaProps {
  tone?: 'light' | 'dark';
}

// Botones de la landing. "Crear cuenta" abre directo el registro de
// Keycloak (prompt=create); los dos vuelven a /devices con la sesión.
export function AuthCta({ tone = 'light' }: AuthCtaProps) {
  const auth = useAuth();
  const dark = tone === 'dark';

  if (auth.isAuthenticated) {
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
          onClick={() => auth.signinRedirect({ prompt: 'create' })}
          className={`btn ${dark ? 'btn-on-dark' : 'btn-primary'}`}
        >
          Crear cuenta
        </button>
        <button
          onClick={() => auth.signinRedirect()}
          className={`btn ${dark ? 'btn-ghost-dark' : 'btn-secondary'}`}
        >
          Ingresar
        </button>
      </div>
      {auth.error && !dark && (
        <p role="alert" className="text-sm text-danger">
          No se pudo iniciar sesión: {auth.error.message}. Probá de nuevo.
        </p>
      )}
    </div>
  );
}
