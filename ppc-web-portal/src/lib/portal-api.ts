// Pedidos del navegador al servidor del portal (/api/...), con el token de
// la sesión. Si el servidor no acepta el token, se renueva y se prueba una
// vez más.
export type ApiResult<T> =
  | { ok: true; data: T }
  // `code` es el motivo, para quien necesita distinguirlo; `status` 0 si no hubo respuesta
  | { ok: false; error: string; code?: string; status: number; data: Record<string, unknown> };

export interface ApiSession {
  getToken: () => Promise<string | null>;
  renew: (force?: boolean) => Promise<boolean>;
}

export const NO_SESSION = 'no_session';

export async function portalRequest<T>(
  session: ApiSession | null, method: string, path: string, body?: object,
): Promise<ApiResult<T>> {
  const send = (token: string | null) => fetch(path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  try {
    let token: string | null = null;
    if (session) {
      token = await session.getToken();
      if (!token) return { ok: false, error: 'Tu sesión venció. Ingresá de nuevo y repetilo.', code: NO_SESSION, status: 401, data: {} };
    }
    let res = await send(token);
    if (res.status === 401 && session && (await session.renew(true))) {
      const fresh = await session.getToken();
      if (fresh) res = await send(fresh);
    }
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.ok) return { ok: true, data: data as T };
    return {
      ok: false,
      error: typeof data.error === 'string' ? data.error : `No se pudo completar (error ${res.status}).`,
      code: typeof data.code === 'string' ? data.code : res.status === 401 ? NO_SESSION : undefined,
      status: res.status,
      data,
    };
  } catch {
    return { ok: false, error: 'No se pudo conectar con el portal. Revisá tu conexión y probá de nuevo.', status: 0, data: {} };
  }
}
