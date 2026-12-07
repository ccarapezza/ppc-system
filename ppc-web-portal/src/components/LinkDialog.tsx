'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useDevices } from '@/contexts/DeviceContext';

const CODE_LENGTH = 6;

interface LinkDialogProps {
  onClose: () => void;
  onLinked: (name?: string) => void;
}

// Diálogo para vincular una placa con el código que muestra su página local.
// Un único input real (invisible) sobre seis casillas: se puede pegar el
// código entero y el teclado del celular funciona como siempre.
export function LinkDialog({ onClose, onLinked }: LinkDialogProps) {
  const { linkDeviceByCode } = useDevices();
  const [code, setCode] = useState('');
  const [focused, setFocused] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Quien vincula es dueña de varios grupos: a cuál va la placa
  const [choices, setChoices] = useState<{ id: string; name: string }[] | null>(null);
  const [groupId, setGroupId] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async () => {
    if (code.length < CODE_LENGTH || loading) return;
    setLoading(true);
    setError(null);
    const result = await linkDeviceByCode(code, choices ? groupId : undefined);
    setLoading(false);
    if (result.ok) {
      onLinked(result.name);
    } else if (result.groups?.length) {
      // El código era bueno: falta decir a qué grupo va
      setChoices(result.groups);
      setGroupId((current) => (result.groups?.some((group) => group.id === current) ? current : result.groups?.[0].id ?? ''));
    } else {
      setError(result.error);
      inputRef.current?.select();
    }
  };

  const activeIndex = Math.min(code.length, CODE_LENGTH - 1);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-3 sm:items-center sm:p-4">
      <div className="dialog-backdrop absolute inset-0 bg-ink/55" onClick={onClose} aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="link-title"
        aria-describedby="link-help"
        className="dialog-panel relative w-full max-w-[440px] rounded-2xl bg-white p-6 shadow-[0_24px_60px_-20px_rgb(12_27_38/0.5)] sm:p-7"
      >
        <h2 id="link-title" className="display text-[26px]">
          Vincular placa
        </h2>
        <p id="link-help" className="mt-2 text-[15px] leading-relaxed text-ink-soft">
          Escribí el código de 6 letras y números que muestra la página de la placa, en{' '}
          <b className="font-semibold text-ink">Vincular</b>. Cambia cada 5 minutos.
        </p>

        <div className="relative mt-6">
          <label htmlFor="link-code" className="sr-only">
            Código de vinculación
          </label>
          <input
            id="link-code"
            ref={inputRef}
            value={code}
            onChange={(e) => {
              setCode(e.target.value.replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, CODE_LENGTH));
              setError(null);
            }}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            maxLength={CODE_LENGTH}
            autoComplete="one-time-code"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'link-error' : undefined}
            className="absolute inset-0 z-10 h-full w-full cursor-text opacity-0"
          />
          <div className="grid grid-cols-6 gap-2" aria-hidden>
            {Array.from({ length: CODE_LENGTH }, (_, i) => {
              const ch = code[i];
              const active = focused && i === activeIndex && !loading;
              return (
                <span
                  key={i}
                  className={`flex h-14 items-center justify-center rounded-lg border-2 font-mono text-[26px] font-bold transition-colors duration-150 ${
                    error
                      ? 'border-danger/50'
                      : active
                        ? 'border-cobalt'
                        : ch
                          ? 'border-ink/35'
                          : 'border-line'
                  }`}
                >
                  {ch ?? (active ? <span className="h-7 w-[2px] animate-pulse bg-cobalt" /> : '')}
                </span>
              );
            })}
          </div>
        </div>

        {choices && (
          <fieldset className="mt-5">
            <legend className="text-[15px] font-semibold">¿A qué grupo va la placa?</legend>
            <div className="mt-2 space-y-2">
              {choices.map((group) => (
                <label
                  key={group.id}
                  className={`flex min-h-[44px] cursor-pointer items-center gap-3 rounded-lg border-[1.5px] px-3 text-[15px] ${
                    groupId === group.id ? 'border-ink' : 'border-line'
                  }`}
                >
                  <input
                    type="radio"
                    name="link-group"
                    value={group.id}
                    checked={groupId === group.id}
                    onChange={() => setGroupId(group.id)}
                    className="size-4 accent-ink"
                  />
                  <span className="min-w-0 truncate">{group.name}</span>
                </label>
              ))}
            </div>
            <p className="mt-2 text-[13px] leading-relaxed text-ink-soft">La van a ver todas las personas de ese grupo.</p>
          </fieldset>
        )}

        {error && (
          <p id="link-error" role="alert" className="mt-3 text-sm text-danger">
            {error}
          </p>
        )}

        <div className="mt-6 flex gap-3">
          <button onClick={onClose} className="btn btn-secondary flex-1">
            Cancelar
          </button>
          <button onClick={submit} disabled={code.length < CODE_LENGTH || loading} className="btn btn-primary flex-1">
            {loading ? 'Vinculando…' : 'Vincular'}
          </button>
        </div>

        <Link href="/#vincular" className="mt-5 inline-block text-sm font-semibold text-cobalt underline-offset-4 hover:underline">
          ¿Dónde encuentro el código?
        </Link>
      </div>
    </div>
  );
}
