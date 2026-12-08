// Un Keycloak de mentira que firma tokens de verdad: el servidor del portal
// los verifica igual que a los de Keycloak (misma firma RS256, mismas claves
// publicadas en /certs), así las pruebas pasan por las rutas reales.
import http from 'node:http';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';

export const CLIENT_ID = 'ppc-portal';

export async function startIdp({ port = 0 } = {}) {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'prueba', alg: 'RS256', use: 'sig' };
  // Otra clave, que el portal no conoce: para probar un token ajeno
  const stranger = await generateKeyPair('RS256');
  const handlers = [];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    res.setHeader('Access-Control-Allow-Origin', '*');
    // Authorization hay que nombrarlo: el comodín no lo incluye
    res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    for (const handler of handlers) if (await handler(req, res, url)) return undefined;
    if (url.pathname.endsWith('/protocol/openid-connect/certs')) {
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ keys: [jwk] }));
    }
    return res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const issuer = `http://localhost:${server.address().port}/auth/realms/ppc`;

  // Token de acceso como los de Keycloak. `claims` pisa lo que haga falta.
  const mint = (user, { lifetime = 300, key = privateKey, ...claims } = {}) => {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({
      typ: 'Bearer', azp: CLIENT_ID, scope: 'openid profile email',
      email: user.email, email_verified: user.verified !== false, name: user.name, given_name: user.givenName, preferred_username: user.email,
      ...claims,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'prueba', typ: 'JWT' })
      .setIssuer(issuer).setSubject(user.sub).setIssuedAt(now).setExpirationTime(now + lifetime)
      .sign(key);
  };

  return {
    issuer,
    mint,
    strangerKey: stranger.privateKey,
    // Para sumarle pantallas (ingreso, registro): cada una contesta true si atendió el pedido
    handle: (handler) => handlers.push(handler),
    stop: () => new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections?.();
    }),
  };
}
