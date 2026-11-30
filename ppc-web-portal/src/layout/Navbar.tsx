'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from 'react-oidc-context';
import { Logo } from '@/components/Logo';

const LANDING_LINKS = [
  { name: 'Cómo vincular', href: '#vincular' },
  { name: 'Ayuda', href: '#ayuda' },
];

const Navbar = () => {
  const auth = useAuth();
  const pathname = usePathname();
  const signedIn = auth.isAuthenticated;
  const userName = auth.user?.profile.given_name ?? auth.user?.profile.email;
  const onLanding = pathname === '/';

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-paper/90 backdrop-blur-md">
      <nav className="mx-auto flex h-16 max-w-[1240px] items-center gap-6 px-4 sm:px-6 lg:px-8" aria-label="Principal">
        <Link href={signedIn ? '/devices' : '/'} className="flex items-center gap-3 text-ink">
          <Logo className="h-[22px] w-auto" />
          <span className="hidden border-l border-line pl-3 text-sm font-medium text-ink-soft sm:inline">
            Portal de placas
          </span>
        </Link>

        <div className="ml-auto flex items-center gap-1 sm:gap-2">
          {/* Fuera de la landing, mientras se resuelve la sesión no se muestra nada: evita el parpadeo de "Ingresar" */}
          {auth.isLoading && !onLanding ? null : signedIn ? (
            <>
              <Link
                href="/devices"
                aria-current={pathname === '/devices' ? 'page' : undefined}
                className="rounded-md px-3 py-2 text-sm font-medium text-ink-soft hover:text-ink aria-[current=page]:text-ink"
              >
                Mis placas
              </Link>
              {userName && (
                <span className="hidden max-w-[16ch] truncate px-2 text-sm text-ink-soft md:inline" title={userName}>
                  {userName}
                </span>
              )}
              <button onClick={() => auth.signoutRedirect()} className="btn btn-secondary btn-sm ml-1">
                Salir
              </button>
            </>
          ) : (
            <>
              {onLanding &&
                LANDING_LINKS.map((item) => (
                  <a
                    key={item.href}
                    href={item.href}
                    className="hidden rounded-md px-3 py-2 text-sm font-medium text-ink-soft hover:text-ink md:inline"
                  >
                    {item.name}
                  </a>
                ))}
              <button
                onClick={() => auth.signinRedirect()}
                className="btn btn-sm px-3 font-semibold text-ink hover:text-cobalt"
              >
                Ingresar
              </button>
              <button
                onClick={() => auth.signinRedirect({ prompt: 'create' })}
                className="btn btn-primary btn-sm"
              >
                Crear cuenta
              </button>
            </>
          )}
        </div>
      </nav>
    </header>
  );
};

export default Navbar;
