// Confirm dialog for audited ops actions (reassign, retry dispatch, suspend rider): a reason is required (T27 AC3).
import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/index.ts';

export function ReasonDialog({
  open,
  title,
  confirmLabel,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  confirmLabel: string;
  busy: boolean;
  error: string | null;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState('');
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal?.();
    if (!open && d.open) d.close?.();
    if (open) setReason('');
  }, [open]);
  const valid = reason.trim().length >= 3;

  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={onClose}
      className="m-auto w-full max-w-md rounded-xl p-0 backdrop:bg-black/30"
    >
      <form
        method="dialog"
        className="grid gap-3 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) onConfirm(reason.trim());
        }}
      >
        <h2 className="text-lg font-semibold">{title}</h2>
        <label className="grid gap-1 text-sm">
          <span>Reason (required, saved in the audit log)</span>
          <textarea
            value={reason}
            maxLength={200}
            required
            minLength={3}
            onChange={(e) => setReason(e.target.value)}
            className="min-h-20 rounded-lg border border-line px-3 py-2"
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" busy={busy} disabled={!valid}>
            {confirmLabel}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
