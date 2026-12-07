'use client';

// Sesión (Keycloak de OpenRemote, OIDC con Authorization Code + PKCE) y datos
// de las placas. Los proveedores se renderizan también en el servidor: ahí la
// sesión arranca en "cargando", igual que en el primer render del navegador.
// Así la landing sale renderizada desde el servidor y no hay pantalla en
// blanco mientras carga el JS.
import { ReactNode } from 'react';
import { SessionProvider } from '@/contexts/SessionContext';
import { DeviceProvider } from '@/contexts/DeviceContext';
import { GroupProvider } from '@/contexts/GroupContext';
import { SessionGate } from '@/components/SessionGate';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <DeviceProvider>
        <GroupProvider>{children}</GroupProvider>
      </DeviceProvider>
      <SessionGate />
    </SessionProvider>
  );
}
