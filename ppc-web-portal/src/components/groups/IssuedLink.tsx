'use client';

// El link de una invitación recién emitida, para copiarlo y mandarlo. Se ve
// una sola vez: el portal guarda sólo su huella, no el link.
import { useEffect, useRef, useState } from 'react';
import { dayLabel, invitationLink } from './labels';

export interface Issued {
  email: string;
  token: string;
  expiresAt: string;
  // off: el portal no manda correo · sent: lo mandó · failed: no pudo
  mail: 'off' | 'sent' | 'failed';
}

const HOW: Record<Issued['mail'], (email: string) => string> = {
  off: (email) => `Copiá el link y mandáselo a ${email} en un mensaje privado.`,
  sent: (email) => `Le mandamos un correo a ${email}. Si no le llega, copiá el link y mandáselo vos, en un mensaje privado.`,
  failed: (email) => `No pudimos mandarle el correo a ${email}. Copiá el link y mandáselo vos, en un mensaje privado.`,
};

export function IssuedLink({ issued, onDismiss }: { issued: Issued; onDismiss: () => void }) {
  const link = invitationLink(issued.token);
  const inputRef = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState<'no' | 'yes' | 'manual'>('no');

  useEffect(() => setCopied('no'), [issued.token]);
  useEffect(() => {
    if (copied !== 'yes') return;
    const timer = setTimeout(() => setCopied('no'), 4000);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied('yes');
    } catch {
      // Sin permiso para el portapapeles: queda seleccionado para copiarlo a mano
      inputRef.current?.focus();
      inputRef.current?.select();
      setCopied('manual');
    }
  };

  return (
    <div className="issued-link rounded-xl border border-line bg-mist p-4" data-testid="link-invitacion">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[15px] font-semibold">Invitación lista para {issued.email}</p>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Ocultar el link"
          className="-mr-1 -mt-1 flex size-8 shrink-0 items-center justify-center rounded-md text-xl leading-none text-ink-soft hover:text-ink"
        >
          ×
        </button>
      </div>
      <p className="mt-1 text-[14px] leading-relaxed text-ink-soft">{HOW[issued.mail](issued.email)}</p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <label className="sr-only" htmlFor="invitation-link">Link de la invitación</label>
        <input
          id="invitation-link"
          ref={inputRef}
          readOnly
          value={link}
          onFocus={(event) => event.currentTarget.select()}
          className="min-h-[44px] min-w-0 flex-1 rounded-lg border-2 border-signal bg-white px-3 text-[14px] text-ink"
        />
        <button type="button" onClick={copy} className="btn btn-primary shrink-0">
          {copied === 'yes' ? 'Copiado' : 'Copiar link'}
        </button>
      </div>
      <p className="mt-2 text-[13px] leading-relaxed text-ink-soft" role="status">
        {copied === 'manual'
          ? 'No se pudo copiar solo: el link quedó seleccionado, copialo desde ahí.'
          : `Sirve una sola vez, hasta el ${dayLabel(issued.expiresAt)}. Es personal: si lo ve alguien más, podría entrar al grupo en su lugar. Se muestra ahora y no después: si lo perdés, pedí uno nuevo.`}
      </p>
    </div>
  );
}
