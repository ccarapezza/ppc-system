'use client';

// La página de una invitación: /invitacion#<token>.
//
// El token llega después del # (esa parte no viaja al servidor), se guarda en
// la pestaña y se saca de la dirección. Así sigue estando al volver del
// ingreso o del registro de Keycloak, que devuelven a esta página sin él.
// Abrir el link no acepta nada: unirse es tocar el botón, con sesión.
import Link from 'next/link';
import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useDevices } from '@/contexts/DeviceContext';
import { useGroups } from '@/contexts/GroupContext';
import type { Role } from '@/contexts/GroupContext';
import { useSession } from '@/contexts/SessionContext';
import { portalRequest } from '@/lib/portal-api';
import { INVITATION_PATH, invitationToken } from '@/lib/session-core';
import { ROLE_CAN, ROLE_LABEL, dayLabel } from './labels';

type Lookup =
  | { state: 'gone' }
  | { state: 'pending'; group: string; role: Role; invitedBy: string; email: string; expiresAt: string; yours: boolean | null; member: boolean }
  | { state: 'expired'; invitedBy: string; expiredAt: string }
  | { state: 'accepted'; yours: boolean; group?: string };

const TOKEN_KEY = 'ppc.invitacion';

// El token del link que se abrió, o el que quedó guardado en esta pestaña
function readToken(): string | null {
  const fromLink = invitationToken(window.location.hash);
  try {
    if (fromLink) {
      window.sessionStorage.setItem(TOKEN_KEY, fromLink);
      window.history.replaceState(null, '', INVITATION_PATH);
      return fromLink;
    }
    return invitationToken(window.sessionStorage.getItem(TOKEN_KEY));
  } catch {
    // Sin almacenamiento: sirve mientras no se salga de la página
    return fromLink;
  }
}

// Cuando la invitación ya no tiene más recorrido (se usó, venció o no existe),
// el token deja de estar guardado en la pestaña
function forgetToken() {
  try {
    window.sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // Sin almacenamiento no había nada guardado
  }
}

function Sheet({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-line bg-white p-6 sm:p-8">
      <h1 className="display text-[clamp(1.6rem,4vw,2rem)]">{title}</h1>
      <div className="mt-3 space-y-4 text-[16px] leading-relaxed text-ink-soft">{children}</div>
    </div>
  );
}

const toDevices = (
  <Link href="/devices" className="btn btn-primary">
    Ver las placas <span aria-hidden>→</span>
  </Link>
);
const toHome = (
  <Link href="/" className="text-sm font-semibold text-cobalt underline-offset-4 hover:underline">
    Ir al inicio
  </Link>
);

export function InvitationView() {
  const { status, user, loginError, getToken, renew, login, logout } = useSession();
  const { refresh: refreshGroups } = useGroups();
  const { requestDeviceInfo } = useDevices();
  const signedIn = status === 'ok' || status === 'recovering';
  const settled = status !== 'loading';
  const userId = signedIn ? user?.sub : undefined;

  // undefined: todavía no se leyó
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [view, setView] = useState<Lookup | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joined, setJoined] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    const read = () => setToken(readToken());
    read();
    // Se pegó otro link en la misma pestaña
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);

  // Lo que dice el servidor de esta invitación, para quien la está mirando
  const round = useRef(0);
  const lookup = useCallback(async () => {
    if (!token) return;
    const mine = (round.current += 1);
    setProblem(null);
    const body = { token };
    let result = await portalRequest<{ invitation: Lookup }>(userId ? { getToken, renew } : null, 'POST', '/api/invitations/lookup', body);
    // La sesión se cayó justo ahora: la invitación se puede ver igual, sin ella
    if (!result.ok && result.status === 401) {
      result = await portalRequest<{ invitation: Lookup }>(null, 'POST', '/api/invitations/lookup', body);
    }
    if (mine !== round.current) return;
    if (result.ok && result.data.invitation) {
      if (result.data.invitation.state !== 'pending') forgetToken();
      setView(result.data.invitation);
    } else setProblem(result.ok ? 'No se pudo leer la invitación.' : result.error);
  }, [token, userId, getToken, renew]);

  useEffect(() => {
    if (!settled || !token) return;
    setView(null);
    setJoined(null);
    setJoinError(null);
    void lookup();
  }, [settled, token, lookup]);

  const join = async () => {
    if (!token || joining) return;
    setJoining(true);
    setJoinError(null);
    const result = await portalRequest<{ group: string }>({ getToken, renew }, 'POST', '/api/invitations/accept', { token });
    setJoining(false);
    if (result.ok) {
      forgetToken();
      setJoined(result.data.group);
      // «Mis placas» ya las tiene cuando la persona llega
      void refreshGroups();
      requestDeviceInfo('');
      return;
    }
    // Cambió mientras la miraba (la anularon, venció, la usaron): se muestra como quedó
    if (['invitation_gone', 'invitation_used', 'invitation_expired', 'other_account'].includes(result.code ?? '')) {
      setView(null);
      void lookup();
      return;
    }
    setJoinError(result.error);
  };

  const enter = (create: boolean, email: string) => login({ create, returnTo: INVITATION_PATH, loginHint: email });
  const switchAccount = () => {
    setLeaving(true);
    void logout({ returnTo: INVITATION_PATH });
  };

  let content: ReactNode;
  if (token === null) {
    content = (
      <Sheet title="Falta el link de la invitación">
        <p>
          Para unirte a un grupo abrí el link completo que te mandaron. Si lo copiaste a mano, fijate que no le falte el final.
        </p>
        <p>{toHome}</p>
      </Sheet>
    );
  } else if (problem) {
    content = (
      <Sheet title="No se pudo leer la invitación">
        <p role="alert" className="text-danger">{problem}</p>
        <p>
          <button type="button" onClick={() => void lookup()} className="btn btn-primary">
            Probar de nuevo
          </button>
        </p>
      </Sheet>
    );
  } else if (!view || token === undefined || leaving) {
    content = (
      <div className="rounded-2xl border border-line bg-white p-6 sm:p-8" aria-busy="true">
        <p className="sr-only">Leyendo la invitación…</p>
        <div className="h-8 w-3/4 animate-pulse rounded-lg bg-mist" />
        <div className="mt-5 h-4 w-full animate-pulse rounded bg-mist" />
        <div className="mt-2 h-4 w-2/3 animate-pulse rounded bg-mist" />
        <div className="mt-7 h-11 w-44 animate-pulse rounded-lg bg-mist" />
      </div>
    );
  } else if (view.state === 'gone') {
    content = (
      <Sheet title="Esta invitación no existe o ya no sirve">
        <p>Puede que la hayan anulado o reemplazado por otra. Pedile a quien te invitó que te mande una nueva.</p>
        <p>{signedIn ? toDevices : toHome}</p>
      </Sheet>
    );
  } else if (view.state === 'expired') {
    content = (
      <Sheet title="Esta invitación venció">
        <p>
          Venció el {dayLabel(view.expiredAt)}. Pedile a{' '}
          <b className="font-semibold text-ink">{view.invitedBy || 'quien te invitó'}</b> que te mande otra.
        </p>
        <p>{signedIn ? toDevices : toHome}</p>
      </Sheet>
    );
  } else if (view.state === 'accepted') {
    content = view.yours ? (
      <Sheet title={`Ya sos parte de «${view.group ?? 'el grupo'}»`}>
        <p>Sus placas están en «Mis placas», junto con las tuyas.</p>
        <p>{toDevices}</p>
      </Sheet>
    ) : (
      <Sheet title="Esta invitación ya se usó">
        <p>Cada invitación sirve una sola vez. Si era para vos y no llegaste a unirte, pedí que te manden otra.</p>
        <p>{signedIn ? toDevices : toHome}</p>
      </Sheet>
    );
  } else if (joined !== null || view.member) {
    content = (
      <Sheet title={`Ya sos parte de «${joined ?? view.group}»`}>
        <p>
          {joined !== null
            ? 'Sus placas ya están en «Mis placas». Si no las ves enseguida, aparecen en unos segundos.'
            : 'Sus placas están en «Mis placas», junto con las tuyas.'}
        </p>
        <p>{toDevices}</p>
      </Sheet>
    );
  } else {
    content = (
      <article className="overflow-hidden rounded-2xl border border-line bg-white" aria-labelledby="invitation-title">
        <div className="relative bg-mask px-6 py-6 text-white sm:px-8 sm:py-7">
          <span className="absolute right-5 top-5 size-3.5 rounded-full border-[3px] border-pad" aria-hidden />
          <p className="font-mono text-[12px] uppercase tracking-[0.14em] text-white/75">Invitación a un grupo</p>
          <h1 id="invitation-title" className="display mt-2 text-[clamp(1.7rem,5vw,2.2rem)]">{view.group}</h1>
          <p className="mt-2 text-[16px] text-white/90">
            <b className="font-semibold text-white">{view.invitedBy || 'Alguien del grupo'}</b> te invitó a sumarte.
          </p>
        </div>

        <dl className="divide-y divide-line px-6 text-[15px] sm:px-8">
          <div className="grid gap-x-4 gap-y-1 py-3.5 sm:grid-cols-[7.5rem_1fr]">
            <dt className="text-ink-soft">Rol</dt>
            <dd>
              <span className="font-semibold">{ROLE_LABEL[view.role]}.</span> {ROLE_CAN[view.role]}
            </dd>
          </div>
          <div className="grid gap-x-4 gap-y-1 py-3.5 sm:grid-cols-[7.5rem_1fr]">
            <dt className="text-ink-soft">Es para</dt>
            <dd className="[overflow-wrap:anywhere] font-semibold">{view.email}</dd>
          </div>
          <div className="grid gap-x-4 gap-y-1 py-3.5 sm:grid-cols-[7.5rem_1fr]">
            <dt className="text-ink-soft">Sirve hasta</dt>
            <dd>el {dayLabel(view.expiresAt)}, una sola vez</dd>
          </div>
        </dl>

        <div className="border-t border-line bg-mist px-6 py-6 sm:px-8">
          {!signedIn ? (
            <>
              <p className="text-[15px] leading-relaxed">
                Para unirte necesitás una cuenta de PPC con ese email. Si todavía no la tenés, creala ahora.
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button type="button" onClick={() => enter(true, view.email)} className="btn btn-primary">
                  Crear cuenta
                </button>
                <button type="button" onClick={() => enter(false, view.email)} className="btn btn-secondary bg-white">
                  Ya tengo cuenta
                </button>
              </div>
              {loginError && <p role="alert" className="mt-3 text-[14px] text-danger">{loginError}</p>}
            </>
          ) : view.yours ? (
            <>
              <button type="button" onClick={() => void join()} disabled={joining} className="btn btn-primary">
                {joining ? 'Uniéndote…' : 'Unirme al grupo'}
              </button>
              <p className="mt-3 text-[14px] leading-relaxed text-ink-soft">
                Vas a ver sus placas en «Mis placas». Podés salir del grupo cuando quieras.
              </p>
              {joinError && <p role="alert" className="mt-3 text-[14px] text-danger">{joinError}</p>}
            </>
          ) : (
            <div role="alert">
              <p className="text-[16px] font-semibold">Entraste con otra cuenta</p>
              <p className="mt-1 text-[15px] leading-relaxed text-ink-soft">
                Esta invitación es para <b className="[overflow-wrap:anywhere] font-semibold text-ink">{view.email}</b>
                {user?.email ? <> y entraste como <b className="[overflow-wrap:anywhere] font-semibold text-ink">{user.email}</b></> : null}.
                Salí y entrá con esa cuenta para unirte.
              </p>
              <button type="button" onClick={switchAccount} className="btn btn-primary mt-4">
                Salir y entrar con otra cuenta
              </button>
            </div>
          )}
        </div>
      </article>
    );
  }

  return <div className="mx-auto w-full max-w-[600px] px-4 py-10 sm:px-6 sm:py-14">{content}</div>;
}
