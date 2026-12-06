'use client';

// Confirmación antes de una acción que no conviene disparar sin querer.
// Usa <dialog> nativo: atrapa el foco, va por encima de los otros diálogos y
// se cierra con Escape. El foco arranca en «Cancelar».
import { ReactNode, useEffect, useId, useRef } from 'react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  // El detalle de lo que se va a hacer
  children: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open, title, children, confirmLabel, cancelLabel = 'Cancelar', tone = 'primary', onConfirm, onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    if (!dialog.open) dialog.showModal();
    cancelRef.current?.focus();

    // Escape cierra sólo esta confirmación, no el diálogo que está debajo
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') event.stopPropagation();
    };
    const onNativeCancel = (event: Event) => {
      event.preventDefault();
      onCancelRef.current();
    };
    dialog.addEventListener('keydown', onKeyDown);
    dialog.addEventListener('cancel', onNativeCancel);
    return () => {
      dialog.removeEventListener('keydown', onKeyDown);
      dialog.removeEventListener('cancel', onNativeCancel);
      if (dialog.open) dialog.close();
    };
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      // Un toque afuera del panel (sobre el fondo) cancela
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
      className="dialog-panel m-auto mb-3 w-[calc(100%-1.5rem)] max-w-[440px] rounded-2xl bg-white p-0 text-ink shadow-[0_24px_60px_-20px_rgb(12_27_38/0.5)] backdrop:bg-ink/55 sm:mb-auto"
    >
      <div className="p-6 sm:p-7">
        <h2 id={titleId} className="display text-[24px]">{title}</h2>
        <div className="mt-3 text-[15px] leading-relaxed">{children}</div>
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button ref={cancelRef} type="button" onClick={onCancel} className="btn btn-secondary">
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`btn ${tone === 'danger' ? 'bg-danger text-white' : 'btn-primary'}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
