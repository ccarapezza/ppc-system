// Cliente OIDC del portal: Keycloak de OpenRemote, Authorization Code + PKCE.
// Sólo navegador. El estado de la sesión lo lleva contexts/SessionContext.tsx.
import { UserManager, WebStorageStateStore } from 'oidc-client-ts';
import { config } from './config';

let manager: UserManager | undefined;

export function getUserManager(): UserManager {
  if (typeof window === 'undefined') throw new Error('El cliente de sesión sólo existe en el navegador');
  if (!manager) {
    const origin = window.location.origin;
    manager = new UserManager({
      authority: config.oidcAuthority,
      client_id: config.oidcClientId,
      redirect_uri: `${origin}/devices`,
      post_logout_redirect_uri: `${origin}/`,
      scope: 'openid profile email',
      // La renovación la maneja SessionContext: la de la librería no reintenta
      // cuando falla la red, que es lo que pasa al despertar el celular
      automaticSilentRenew: false,
      silentRequestTimeoutInSeconds: 8,
      // En localStorage la sesión sigue aunque el celular cierre la pestaña
      // (dura lo que dure la sesión de Keycloak). «Salir» la borra.
      userStore: new WebStorageStateStore({ store: window.localStorage }),
    });
  }
  return manager;
}

// La página volvió del ingreso de Keycloak (?code=…&state=… o ?error=…&state=…)
export function hasAuthParams(): boolean {
  const params = new URLSearchParams(window.location.search);
  return Boolean((params.get('code') || params.get('error')) && params.get('state'));
}

// Clave bajo la que la librería guarda al usuario (para enterarse de lo que
// hace otra pestaña)
export const USER_STORAGE_PREFIX = 'oidc.user:';
