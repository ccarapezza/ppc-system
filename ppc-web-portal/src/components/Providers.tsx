'use client';

// Login con el Keycloak de OpenRemote (OIDC, Authorization Code + PKCE).
// oidc-client-ts usa window y sessionStorage, así que todo lo que depende
// de la sesión se monta sólo en el navegador.
import { ReactNode, useEffect, useState } from 'react';
import { AuthProvider } from 'react-oidc-context';
import { WebStorageStateStore } from 'oidc-client-ts';
import { config } from '@/lib/config';
import { DeviceProvider } from '@/contexts/DeviceContext';

export function Providers({ children }: { children: ReactNode }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;

  const origin = window.location.origin;
  return (
    <AuthProvider
      authority={config.oidcAuthority}
      client_id={config.oidcClientId}
      redirect_uri={`${origin}/devices`}
      post_logout_redirect_uri={`${origin}/`}
      scope="openid profile email"
      automaticSilentRenew
      userStore={new WebStorageStateStore({ store: window.sessionStorage })}
      // Saca ?code=...&state=... de la URL después del login
      onSigninCallback={() => window.history.replaceState({}, document.title, window.location.pathname)}
    >
      <DeviceProvider>{children}</DeviceProvider>
    </AuthProvider>
  );
}
