'use client';

// Un grupo, en /devices?grupo=<id>: quiénes están, las invitaciones en pie,
// sus placas y lo que se puede hacer con el grupo. Lo que es sólo de dueños
// no se le muestra a un miembro; igual, quien decide es el servidor.
import { FormEvent, ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useDevices } from '@/contexts/DeviceContext';
import { useGroups } from '@/contexts/GroupContext';
import type { Group, Role } from '@/contexts/GroupContext';
import type { Device } from '@/types/mqtt';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { IssuedLink } from './IssuedLink';
import type { Issued } from './IssuedLink';
import { ROLE_CAN, ROLE_LABEL, dayLabel, plural } from './labels';

interface Member {
  userId: string;
  name: string;
  role: Role;
  you: boolean;
  email?: string;
}

interface Invitation {
  id: string;
  email: string;
  role: Role;
  expiresAt: string;
  expired: boolean;
}

interface IssuedAnswer {
  invitation: Invitation;
  token: string;
  mail: Issued['mail'];
}

interface GroupPanelProps {
  group: Group;
  // Abrir con el cursor en el email a invitar
  focusInvite?: boolean;
  onClose: () => void;
  onOpenGroup: (groupId: string) => void;
  onNotice: (text: string, failed?: boolean) => void;
}

type Confirming =
  | { kind: 'remove'; member: Member }
  | { kind: 'leave' }
  | { kind: 'delete' }
  | { kind: 'unlink'; device: Device }
  | { kind: 'move'; device: Device };

const fieldClass = 'min-h-[44px] rounded-lg border-[1.5px] border-ink/22 bg-white px-3 text-[15px] text-ink placeholder:text-ink-soft/70';

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="rounded-xl border border-line p-4 sm:p-5">
      <h3 id={id} className="flex items-baseline gap-2 text-[17px] font-semibold">
        {title}
        {count !== undefined && <span className="font-mono text-[13px] font-normal text-ink-soft">{count}</span>}
      </h3>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Problem({ children }: { children: ReactNode }) {
  return <p role="alert" className="mt-3 text-[14px] leading-relaxed text-danger">{children}</p>;
}

export function GroupPanel({ group, focusInvite, onClose, onOpenGroup, onNotice }: GroupPanelProps) {
  const { groups, refresh, request } = useGroups();
  const { devices, unlinkDevice, requestDeviceInfo } = useDevices();
  const isOwner = group.role === 'owner';
  const base = `/api/groups/${group.id}`;
  const boards = group.boards
    .map((assetId) => devices.find((device) => device.asset_id === assetId))
    .filter((device): device is Device => device !== undefined);
  // Otros grupos a los que esta persona puede mudar una placa
  const destinations = groups.filter((other) => other.role === 'owner' && other.id !== group.id);

  const [members, setMembers] = useState<Member[] | null>(null);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [mailOn, setMailOn] = useState(false);
  // Con qué rol se puede invitar: también como dueño sólo si se verifican los emails
  const [roles, setRoles] = useState<Role[]>(['member']);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const [moveTo, setMoveTo] = useState('');

  // ── Lo que se lee del servidor ──
  const load = useCallback(async () => {
    const [people, pending] = await Promise.all([
      request<{ members: Member[] }>('GET', `${base}/members`),
      isOwner ? request<{ invitations: Invitation[]; mail: boolean; roles?: Role[] }>('GET', `${base}/invitations`) : null,
    ]);
    if (!people.ok) {
      setLoadError(people.error);
      return;
    }
    setLoadError(null);
    setMembers(people.data.members);
    if (pending?.ok) {
      setInvitations(pending.data.invitations);
      setMailOn(pending.data.mail);
      setRoles(pending.data.roles?.length ? pending.data.roles : ['member']);
    }
  }, [base, isOwner, request]);

  useEffect(() => {
    setMembers(null);
    setInvitations([]);
  }, [group.id]);
  // Al abrir, y cuando cambia la cantidad de personas (alguien aceptó una invitación)
  useEffect(() => {
    void load();
  }, [group.members, load]);

  const closeRef = useRef<HTMLButtonElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusInvite && isOwner) emailRef.current?.focus();
    else closeRef.current?.focus();
  }, [focusInvite, isOwner, group.id]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // ── Invitar ──
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Role>('member');
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [issued, setIssued] = useState<Issued | null>(null);
  useEffect(() => {
    setIssued(null);
    setInviteError(null);
    setEmail('');
    setInviteRole('member');
  }, [group.id]);
  const role: Role = roles.includes(inviteRole) ? inviteRole : 'member';

  const showIssued = (answer: IssuedAnswer) => {
    setIssued({ email: answer.invitation.email, token: answer.token, expiresAt: answer.invitation.expiresAt, mail: answer.mail });
    void load();
  };

  const invite = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !email.trim()) return;
    setBusy('invite');
    setInviteError(null);
    const result = await request<IssuedAnswer>('POST', `${base}/invitations`, { email, role });
    setBusy(null);
    if (!result.ok) {
      setInviteError(result.error);
      emailRef.current?.focus();
      return;
    }
    setEmail('');
    setInviteRole('member');
    showIssued(result.data);
  };

  const [pendingError, setPendingError] = useState<string | null>(null);
  const resend = async (invitation: Invitation) => {
    if (busy) return;
    setBusy(`resend:${invitation.id}`);
    setPendingError(null);
    const result = await request<IssuedAnswer>('POST', `${base}/invitations/${invitation.id}/resend`);
    setBusy(null);
    if (result.ok) showIssued(result.data);
    else {
      setPendingError(result.error);
      void load();
    }
  };
  const revoke = async (invitation: Invitation) => {
    if (busy) return;
    setBusy(`revoke:${invitation.id}`);
    setPendingError(null);
    const result = await request('DELETE', `${base}/invitations/${invitation.id}`);
    setBusy(null);
    if (!result.ok) setPendingError(result.error);
    if (issued?.email === invitation.email) setIssued(null);
    void load();
  };

  // ── Personas ──
  const [peopleError, setPeopleError] = useState<string | null>(null);
  const changeRole = async (member: Member, next: Role) => {
    if (busy || next === member.role) return;
    setBusy(`role:${member.userId}`);
    setPeopleError(null);
    const result = await request('PATCH', `${base}/members/${encodeURIComponent(member.userId)}`, { role: next });
    setBusy(null);
    if (!result.ok) setPeopleError(result.error);
    await Promise.all([load(), refresh()]);
  };
  const removeMember = async (member: Member) => {
    setConfirming(null);
    setBusy(`remove:${member.userId}`);
    setPeopleError(null);
    const result = await request('DELETE', `${base}/members/${encodeURIComponent(member.userId)}`);
    setBusy(null);
    if (!result.ok) setPeopleError(result.error);
    else onNotice(`${member.name || 'Esa persona'} ya no está en el grupo.`);
    await Promise.all([load(), refresh()]);
  };

  // ── Placas ──
  const [boardsError, setBoardsError] = useState<string | null>(null);
  const unlink = async (device: Device) => {
    setConfirming(null);
    setBusy(`unlink:${device.device_id}`);
    setBoardsError(null);
    const result = await unlinkDevice(device.device_id);
    setBusy(null);
    if (!result.ok) setBoardsError(result.error);
    else onNotice(`"${device.device_name}" quedó desvinculada.`);
    await refresh();
  };
  const move = async (device: Device) => {
    const target = destinations.find((other) => other.id === moveTo);
    setConfirming(null);
    if (!target || !device.asset_id) return;
    setBusy(`move:${device.device_id}`);
    setBoardsError(null);
    const result = await request('PUT', `/api/groups/${target.id}/boards/${encodeURIComponent(device.asset_id)}`);
    setBusy(null);
    if (!result.ok) setBoardsError(result.error);
    else onNotice(`"${device.device_name}" pasó a «${target.name}».`);
    await refresh();
    requestDeviceInfo(device.device_id);
  };

  // ── El grupo ──
  const [name, setName] = useState(group.name);
  const [groupError, setGroupError] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    setName(group.name);
    setGroupError(null);
    setCreating(false);
    setNewName('');
  }, [group.id, group.name]);

  const rename = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || name.trim() === group.name || !name.trim()) return;
    setBusy('rename');
    setGroupError(null);
    const result = await request('PATCH', base, { name });
    setBusy(null);
    if (!result.ok) setGroupError(result.error);
    await refresh();
  };
  const leave = async () => {
    const me = members?.find((member) => member.you);
    setConfirming(null);
    if (!me) return;
    setBusy('leave');
    setGroupError(null);
    const result = await request('DELETE', `${base}/members/${encodeURIComponent(me.userId)}`);
    setBusy(null);
    if (!result.ok) {
      setGroupError(result.error);
      return;
    }
    onNotice(`Saliste de «${group.name}».`);
    onClose();
    await refresh();
    requestDeviceInfo('');
  };
  const remove = async () => {
    setConfirming(null);
    setBusy('delete');
    setGroupError(null);
    const result = await request('DELETE', base);
    setBusy(null);
    if (!result.ok) {
      setGroupError(result.error);
      return;
    }
    onNotice(`Se eliminó el grupo «${group.name}».`);
    onClose();
    await refresh();
  };
  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !newName.trim()) return;
    setBusy('create');
    setGroupError(null);
    const result = await request<{ group: { id: string; name: string } }>('POST', '/api/groups', { name: newName });
    setBusy(null);
    if (!result.ok) {
      setGroupError(result.error);
      return;
    }
    await refresh();
    onNotice(`Se creó el grupo «${result.data.group.name}».`);
    onOpenGroup(result.data.group.id);
  };

  const owners = members?.filter((member) => member.role === 'owner').length ?? 0;
  const lastOwner = isOwner && owners === 1;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
      <div className="dialog-backdrop absolute inset-0 bg-ink/55" onClick={onClose} aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="group-title"
        className="dialog-panel relative max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-line bg-white/95 px-4 py-4 backdrop-blur sm:px-6">
          <div className="min-w-0">
            <h2 id="group-title" className="display truncate text-[26px]">{group.name}</h2>
            <p className="mt-0.5 text-[14px] text-ink-soft">
              Grupo · tu rol: <span className="font-semibold text-ink">{ROLE_LABEL[group.role]}</span>
            </p>
          </div>
          <button
            ref={closeRef}
            onClick={onClose}
            aria-label="Cerrar"
            className="btn btn-sm w-9 shrink-0 px-0 text-xl leading-none text-ink-soft hover:text-ink"
          >
            ×
          </button>
        </div>

        <div className="space-y-4 px-4 py-5 sm:p-6">
          {loadError && (
            <div role="alert" className="rounded-xl border border-danger/30 bg-danger/5 px-4 py-3 text-[15px] text-danger">
              {loadError}{' '}
              <button type="button" onClick={() => void load()} className="font-semibold underline underline-offset-4">
                Reintentar
              </button>
            </div>
          )}

          <Section title="Personas" count={members?.length ?? group.members}>
            {!members ? (
              <div className="space-y-2" aria-busy="true">
                <p className="sr-only">Cargando las personas…</p>
                <div className="h-11 animate-pulse rounded-lg bg-mist" />
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {members.map((member) => (
                  <li key={member.userId} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1 basis-[12rem]">
                      <p className="truncate text-[15px] font-semibold">
                        {member.name || 'Sin nombre'}
                        {member.you && <span className="ml-2 rounded border border-line px-1.5 py-px text-[12px] font-medium text-ink-soft">vos</span>}
                      </p>
                      {member.email && <p className="truncate text-[13px] text-ink-soft">{member.email}</p>}
                    </div>
                    {isOwner && !member.you ? (
                      <div className="flex items-center gap-2">
                        <label className="sr-only" htmlFor={`role-${member.userId}`}>Rol de {member.name}</label>
                        <select
                          id={`role-${member.userId}`}
                          value={member.role}
                          disabled={busy !== null}
                          onChange={(event) => void changeRole(member, event.target.value as Role)}
                          className={`${fieldClass} min-h-[36px] text-[14px]`}
                        >
                          <option value="member">{ROLE_LABEL.member}</option>
                          <option value="owner">{ROLE_LABEL.owner}</option>
                        </select>
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => setConfirming({ kind: 'remove', member })}
                          className="btn btn-danger btn-sm"
                        >
                          {busy === `remove:${member.userId}` ? 'Quitando…' : 'Quitar'}
                        </button>
                      </div>
                    ) : (
                      <span className="text-[14px] text-ink-soft">{ROLE_LABEL[member.role]}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {peopleError && <Problem>{peopleError}</Problem>}
          </Section>

          {isOwner && (
            <Section title="Invitar a alguien">
              {group.boards.length === 0 ? (
                <p className="text-[15px] leading-relaxed text-ink-soft">
                  Para invitar, el grupo tiene que tener al menos una placa. Vinculá una con su código o mové una desde otro grupo.
                </p>
              ) : (
                <form onSubmit={invite} noValidate>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <label className="sr-only" htmlFor="invite-email">Email de la persona</label>
                    <input
                      id="invite-email"
                      ref={emailRef}
                      type="email"
                      inputMode="email"
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder="Email de la persona"
                      value={email}
                      onChange={(event) => {
                        setEmail(event.target.value);
                        setInviteError(null);
                      }}
                      aria-invalid={inviteError ? true : undefined}
                      aria-describedby={inviteError ? 'invite-error' : 'invite-role-help'}
                      className={`${fieldClass} min-w-0 flex-1`}
                    />
                    {roles.length > 1 && (
                      <>
                        <label className="sr-only" htmlFor="invite-role">Rol con que entra</label>
                        <select
                          id="invite-role"
                          value={role}
                          disabled={busy !== null}
                          onChange={(event) => setInviteRole(event.target.value as Role)}
                          aria-describedby="invite-role-help"
                          className={fieldClass}
                        >
                          {roles.map((option) => (
                            <option key={option} value={option}>{ROLE_LABEL[option]}</option>
                          ))}
                        </select>
                      </>
                    )}
                    <button type="submit" disabled={busy !== null || !email.trim()} className="btn btn-primary">
                      {busy === 'invite' ? 'Invitando…' : 'Invitar'}
                    </button>
                  </div>
                  <p id="invite-role-help" className="mt-2 text-[13px] leading-relaxed text-ink-soft">
                    Entra como <span className="font-semibold text-ink">{ROLE_LABEL[role]}</span>: {ROLE_CAN[role].charAt(0).toLowerCase()}{ROLE_CAN[role].slice(1)}{' '}
                    {roles.length > 1
                      ? role === 'owner' ? 'También puede quitar a otros dueños, vos incluido.' : ''
                      : `Cuando ya esté en el grupo, la podés pasar a ${ROLE_LABEL.owner} desde «Personas».`}
                  </p>
                  {inviteError && <p id="invite-error" role="alert" className="mt-2 text-[14px] text-danger">{inviteError}</p>}
                </form>
              )}

              {issued && <div className="mt-4"><IssuedLink issued={issued} onDismiss={() => setIssued(null)} /></div>}

              {invitations.length > 0 && (
                <div className="mt-5">
                  <h4 className="text-[14px] font-semibold text-ink-soft">Invitaciones pendientes</h4>
                  <ul className="mt-1 divide-y divide-line">
                    {invitations.map((invitation) => (
                      <li key={invitation.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 last:pb-0">
                        <div className="min-w-0 flex-1 basis-[12rem]">
                          <p className="truncate text-[15px] font-semibold">{invitation.email}</p>
                          <p className={`text-[13px] ${invitation.expired ? 'text-danger' : 'text-ink-soft'}`}>
                            {ROLE_LABEL[invitation.role]} ·{' '}
                            {invitation.expired ? `venció el ${dayLabel(invitation.expiresAt)}` : `sirve hasta el ${dayLabel(invitation.expiresAt)}`}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void resend(invitation)}
                            className="btn btn-secondary btn-sm"
                          >
                            {busy === `resend:${invitation.id}` ? 'Un momento…' : mailOn ? 'Reenviar' : 'Link nuevo'}
                          </button>
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void revoke(invitation)}
                            className="btn btn-danger btn-sm"
                          >
                            {busy === `revoke:${invitation.id}` ? 'Anulando…' : 'Anular'}
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-[13px] leading-relaxed text-ink-soft">
                    {mailOn ? 'Reenviar manda otro correo con un link nuevo' : 'Un link nuevo'}: el anterior deja de servir.
                  </p>
                  {pendingError && <Problem>{pendingError}</Problem>}
                </div>
              )}
            </Section>
          )}

          <Section title="Placas" count={group.boards.length}>
            {group.boards.length === 0 ? (
              <p className="text-[15px] text-ink-soft">Este grupo todavía no tiene placas.</p>
            ) : (
              <ul className="divide-y divide-line">
                {boards.map((device) => (
                  <li key={device.device_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1 basis-[12rem]">
                      <p className="flex items-center gap-2 text-[15px] font-semibold">
                        <span className={`size-2.5 shrink-0 rounded-full ${device.is_online ? 'bg-online' : 'bg-ink/25'}`} aria-hidden />
                        <span className="truncate">{device.device_name}</span>
                        <span className="sr-only">{device.is_online ? '(en línea)' : '(sin conexión)'}</span>
                      </p>
                      <p className="truncate font-mono text-[13px] text-ink-soft">{device.device_id}</p>
                    </div>
                    {isOwner && (
                      <div className="flex items-center gap-2">
                        {destinations.length > 0 && (
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => {
                              setMoveTo(destinations[0].id);
                              setConfirming({ kind: 'move', device });
                            }}
                            className="btn btn-secondary btn-sm"
                          >
                            {busy === `move:${device.device_id}` ? 'Moviendo…' : 'Mover'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => setConfirming({ kind: 'unlink', device })}
                          className="btn btn-danger btn-sm"
                        >
                          {busy === `unlink:${device.device_id}` ? 'Desvinculando…' : 'Desvincular'}
                        </button>
                      </div>
                    )}
                  </li>
                ))}
                {boards.length < group.boards.length && (
                  <li className="py-2.5 text-[14px] text-ink-soft last:pb-0">
                    {plural(group.boards.length - boards.length, 'placa más, que todavía no se pudo leer', 'placas más, que todavía no se pudieron leer')} de la nube.
                  </li>
                )}
              </ul>
            )}
            {boardsError && <Problem>{boardsError}</Problem>}
          </Section>

          <Section title="El grupo">
            {isOwner && (
              <form onSubmit={rename} className="flex flex-col gap-2 sm:flex-row" noValidate>
                <label className="sr-only" htmlFor="group-name">Nombre del grupo</label>
                <input
                  id="group-name"
                  value={name}
                  maxLength={60}
                  onChange={(event) => setName(event.target.value)}
                  className={`${fieldClass} min-w-0 flex-1`}
                />
                <button
                  type="submit"
                  disabled={busy !== null || !name.trim() || name.trim() === group.name}
                  className="btn btn-secondary"
                >
                  {busy === 'rename' ? 'Guardando…' : 'Guardar nombre'}
                </button>
              </form>
            )}

            <div className={`flex flex-wrap items-center gap-2 ${isOwner ? 'mt-4' : ''}`}>
              <button
                type="button"
                disabled={busy !== null || !members}
                onClick={() => setConfirming({ kind: 'leave' })}
                className="btn btn-danger btn-sm"
              >
                {busy === 'leave' ? 'Saliendo…' : 'Salir del grupo'}
              </button>
              {isOwner && (
                <button
                  type="button"
                  disabled={busy !== null || group.boards.length > 0}
                  onClick={() => setConfirming({ kind: 'delete' })}
                  className="btn btn-danger btn-sm"
                >
                  {busy === 'delete' ? 'Eliminando…' : 'Eliminar grupo'}
                </button>
              )}
            </div>
            {isOwner && (lastOwner || group.boards.length > 0) && (
              <p className="mt-2 text-[13px] leading-relaxed text-ink-soft">
                {lastOwner && 'Para salir, antes hacé dueña a otra persona: un grupo no puede quedar sin dueño. '}
                {group.boards.length > 0 && 'Para eliminarlo, primero desvinculá sus placas o movelas a otro grupo.'}
              </p>
            )}
            {groupError && <Problem>{groupError}</Problem>}

            <div className="mt-4 border-t border-line pt-4">
              {creating ? (
                <form onSubmit={create} className="flex flex-col gap-2 sm:flex-row" noValidate>
                  <label className="sr-only" htmlFor="new-group-name">Nombre del grupo nuevo</label>
                  <input
                    id="new-group-name"
                    autoFocus
                    value={newName}
                    maxLength={60}
                    placeholder="Nombre del grupo nuevo"
                    onChange={(event) => setNewName(event.target.value)}
                    className={`${fieldClass} min-w-0 flex-1`}
                  />
                  <button type="submit" disabled={busy !== null || !newName.trim()} className="btn btn-primary">
                    {busy === 'create' ? 'Creando…' : 'Crear grupo'}
                  </button>
                  <button type="button" onClick={() => setCreating(false)} className="btn btn-secondary">
                    Cancelar
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setCreating(true)}
                  className="text-sm font-semibold text-cobalt underline-offset-4 hover:underline"
                >
                  Crear otro grupo
                </button>
              )}
              <p className="mt-2 text-[13px] leading-relaxed text-ink-soft">
                Otro grupo sirve para compartir sólo algunas placas con otras personas.
              </p>
            </div>
          </Section>
        </div>
      </div>

      <ConfirmDialog
        open={confirming?.kind === 'remove'}
        title="¿Quitar a esta persona?"
        confirmLabel="Quitar"
        tone="danger"
        onConfirm={() => confirming?.kind === 'remove' && void removeMember(confirming.member)}
        onCancel={() => setConfirming(null)}
      >
        {confirming?.kind === 'remove' && (
          <p>
            <b className="font-semibold">{confirming.member.name || confirming.member.email || 'Esa persona'}</b> deja de ver y de
            manejar las placas de «{group.name}». Para que vuelva vas a tener que invitarla de nuevo.
          </p>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={confirming?.kind === 'leave'}
        title="¿Salir de este grupo?"
        confirmLabel="Salir del grupo"
        tone="danger"
        onConfirm={() => void leave()}
        onCancel={() => setConfirming(null)}
      >
        <p>
          Dejás de ver y de manejar las placas de «{group.name}». Para volver, alguien que sea dueño te va a tener que invitar.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirming?.kind === 'delete'}
        title="¿Eliminar este grupo?"
        confirmLabel="Eliminar grupo"
        tone="danger"
        onConfirm={() => void remove()}
        onCancel={() => setConfirming(null)}
      >
        <p>
          «{group.name}» se elimina para {group.members > 1 ? `las ${group.members} personas que están` : 'vos'}, con sus
          invitaciones pendientes. No tiene placas, así que no se desvincula ninguna.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirming?.kind === 'unlink'}
        title="¿Desvincular esta placa?"
        confirmLabel="Desvincular"
        tone="danger"
        onConfirm={() => confirming?.kind === 'unlink' && void unlink(confirming.device)}
        onCancel={() => setConfirming(null)}
      >
        {confirming?.kind === 'unlink' && (
          <p>
            <b className="font-semibold">{confirming.device.device_name}</b> sale de «{group.name}»
            {group.members > 1 ? ': deja de verla todo el grupo' : ''}. La placa sigue funcionando; para volver a verla hace
            falta su código de vinculación.
          </p>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={confirming?.kind === 'move'}
        title="Mover la placa a otro grupo"
        confirmLabel="Mover"
        onConfirm={() => confirming?.kind === 'move' && void move(confirming.device)}
        onCancel={() => setConfirming(null)}
      >
        {confirming?.kind === 'move' && (
          <>
            <label htmlFor="move-to" className="block">
              Mover <b className="font-semibold">{confirming.device.device_name}</b> a:
            </label>
            <select
              id="move-to"
              value={moveTo}
              onChange={(event) => setMoveTo(event.target.value)}
              className={`${fieldClass} mt-2 w-full`}
            >
              {destinations.map((other) => (
                <option key={other.id} value={other.id}>{other.name}</option>
              ))}
            </select>
            <p className="mt-3 text-[14px] text-ink-soft">
              La van a ver las personas de ese grupo, y dejan de verla las de «{group.name}» que no estén en él.
            </p>
          </>
        )}
      </ConfirmDialog>
    </div>
  );
}
