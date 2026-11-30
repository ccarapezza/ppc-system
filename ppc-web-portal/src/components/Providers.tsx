'use client';

// Login con el Keycloak de OpenRemote (OIDC, Authorization Code + PKCE).
// El AuthProvider se renderiza también en el servidor: ahí no crea el
// UserManager y arranca en "cargando", igual que en el primer render del
// navegador. Así la landing sale renderizada desde el servidor y no hay
// pantalla en blanco mientras carga el JS.
import { ReactNode } from 'react';
import { AuthProvider } from 'react-oidc-context';
import { WebStorageStateStore } from 'oidc-client-ts';
import { config } from '@/lib/config';
import { DeviceProvider } from '@/contexts/DeviceContext';

const isBrowser = typeof window !== 'undefined';
const origin = isBrowser ? window.location.origin : '';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <AuthProvider
      authority={config.oidcAuthority}
      client_id={config.oidcClientId}
      redirect_uri={`${origin}/devices`}
      post_logout_redirect_uri={`${origin}/`}
      scope="openid profile email"
      automaticSilentRenew
      userStore={isBrowser ? new WebStorageStateStore({ store: window.sessionStorage }) : undefined}
      // Saca ?code=...&state=... de la URL después del login
      onSigninCallback={() => window.history.replaceState({}, document.title, window.location.pathname)}
    >
      <DeviceProvider>{children}</DeviceProvider>
    </AuthProvider>
  );
}
