// A delivery offer with its countdown (T26). At expiry the card calls onExpired and is replaced (AC1).
// Accept uses one Idempotency-Key per offer, and taps while a request is in flight are ignored (AC2).
import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { DECLINE_REASONS, type DeclineReason, type Order, type OfferView } from '@de/shared';
import { Badge, Button, Countdown } from '../../components/index.ts';
import { api, ApiError, newIdempotencyKey } from '../../lib/api-client.ts';
import { formatDistance, formatPaise, humanize } from '../../lib/format.ts';

export function OfferCard({
  offer,
  onExpired,
  onDone,
}: {
  offer: OfferView;
  onExpired: () => void;
  onDone: (accepted: boolean) => void;
}) {
  const key = useRef({ offerId: offer.id, value: newIdempotencyKey() });
  if (key.current.offerId !== offer.id) key.current = { offerId: offer.id, value: newIdempotencyKey() };
  const inFlight = useRef(false);
  const [declining, setDeclining] = useState(false);

  const accept = useMutation({
    mutationFn: () =>
      api.post<{ order: Order }>(
        `/rider/offers/${offer.id}/accept`,
        {},
        { headers: { 'idempotency-key': key.current.value } },
      ),
    onSuccess: () => onDone(true),
    onSettled: () => {
      inFlight.current = false;
    },
  });
  const decline = useMutation({
    mutationFn: (reason: DeclineReason) => api.post(`/rider/offers/${offer.id}/decline`, { reason }),
    onSuccess: () => onDone(false),
  });

  const tapAccept = () => {
    if (inFlight.current) return;
    inFlight.current = true;
    accept.mutate();
  };
  const error = accept.error ?? decline.error;

  return (
    <article
      aria-label="New delivery offer"
      className="grid gap-3 rounded-2xl border-2 border-brand-500 bg-surface p-4"
    >
      <header className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">New order {offer.isBatch && <Badge tone="info">Batch</Badge>}</h2>
        <span className="text-xl">
          <Countdown until={offer.expiresAt} onExpire={onExpired} />
        </span>
      </header>
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <dt className="text-muted">Pickup</dt>
        <dd className="font-medium">{offer.restaurant.name}</dd>
        <dt className="text-muted">To pickup</dt>
        <dd>{offer.pickupDistanceM != null ? formatDistance(offer.pickupDistanceM) : '—'}</dd>
        <dt className="text-muted">Drop area</dt>
        <dd>
          {offer.dropArea.zoneName} (~{formatDistance(offer.dropArea.approxDistanceM)})
        </dd>
        <dt className="text-muted">You earn</dt>
        <dd className="text-lg font-semibold text-emerald-700">{formatPaise(offer.payoutPaise)}</dd>
      </dl>
      {!declining ? (
        <div className="grid grid-cols-2 gap-2">
          <Button large variant="secondary" onClick={() => setDeclining(true)} disabled={accept.isPending}>
            Decline
          </Button>
          <Button large busy={accept.isPending} onClick={tapAccept}>
            Accept
          </Button>
        </div>
      ) : (
        <div className="grid gap-2">
          <p className="text-sm text-muted">Why are you declining?</p>
          <div className="grid grid-cols-2 gap-2">
            {DECLINE_REASONS.map((r) => (
              <Button key={r} large variant="secondary" busy={decline.isPending} onClick={() => decline.mutate(r)}>
                {humanize(r)}
              </Button>
            ))}
          </div>
          <Button variant="ghost" onClick={() => setDeclining(false)}>
            Back
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error instanceof ApiError ? error.message : 'Something went wrong'}
        </p>
      )}
    </article>
  );
}
