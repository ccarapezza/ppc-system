// Configuración pública del portal. Los valores por defecto sirven para el
// stack local de infra/openremote (https://localhost con certificado propio).
export const config = {
  // Keycloak de OpenRemote, realm de los clientes
  oidcAuthority: process.env.NEXT_PUBLIC_OIDC_AUTHORITY ?? 'https://localhost/auth/realms/ppc',
  // Cliente OIDC público del portal (lo crea infra/openremote/poc/setup_keycloak.py)
  oidcClientId: process.env.NEXT_PUBLIC_OIDC_CLIENT_ID ?? 'ppc-portal',
  // API REST de OpenRemote para ese realm
  orApiUrl: process.env.NEXT_PUBLIC_OR_API_URL ?? 'https://localhost/api/ppc',
  orRealm: process.env.NEXT_PUBLIC_OR_REALM ?? 'ppc',
} as const;
