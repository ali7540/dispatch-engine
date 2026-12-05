// Cart summary + "Place order". One order per cart, however many clicks (T24 AC1):
//  - the Idempotency-Key comes from the cart and only changes when the cart changes,
//  - a click while a request is in flight is ignored, and the button shows busy.
import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import type { CreateOrderRequest, Order } from '@de/shared';
import { Button } from '../../components/index.ts';
import { api, ApiError } from '../../lib/api-client.ts';
import { formatPaise } from '../../lib/format.ts';
import { qk } from '../../lib/query-keys.ts';
import { cartStore, cartTotalPaise, useCart } from './cart-store.ts';

export function Checkout() {
  const cart = useCart();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const inFlight = useRef(false);

  const place = useMutation({
    mutationFn: (body: CreateOrderRequest) =>
      api.post<Order>('/orders', body, { headers: { 'idempotency-key': cart.checkoutKey } }),
    onSuccess: (order) => {
      cartStore.clear();
      void qc.invalidateQueries({ queryKey: qk.myOrders });
      navigate(`/customer/orders/${order.id}`);
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });

  if (cart.lines.length === 0) return <p className="text-sm text-muted">Your cart is empty.</p>;
  const missing = !cart.drop?.address.trim() ? 'Add your delivery address first' : null;

  const submit = () => {
    if (inFlight.current || !cart.restaurantId || !cart.drop) return;
    inFlight.current = true;
    place.mutate({
      restaurantId: cart.restaurantId,
      items: cart.lines.map((l) => ({ menuItemId: l.item.id, quantity: l.quantity })),
      drop: cart.drop.point,
      dropAddress: cart.drop.address.trim(),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
  };

  return (
    <div className="grid gap-3">
      <ul className="grid gap-2 text-sm">
        {cart.lines.map((l) => (
          <li key={l.item.id} className="flex items-center justify-between gap-2">
            <span>
              {l.item.name} × {l.quantity}
            </span>
            <span className="flex items-center gap-2">
              {formatPaise(l.item.pricePaise * l.quantity)}
              <button
                type="button"
                aria-label={`Remove one ${l.item.name}`}
                onClick={() => cartStore.remove(l.item.id)}
                className="rounded px-2 text-muted hover:bg-canvas"
              >
                −
              </button>
            </span>
          </li>
        ))}
      </ul>
      <p className="flex justify-between border-t border-line pt-2 font-semibold">
        <span>Items</span>
        <span>{formatPaise(cartTotalPaise(cart.lines))}</span>
      </p>
      <p className="text-xs text-muted">Delivery fee is calculated by the server when you place the order.</p>
      <label className="grid gap-1 text-sm">
        <span>Note for the restaurant (optional)</span>
        <input
          value={note}
          maxLength={200}
          onChange={(e) => setNote(e.target.value)}
          className="rounded-lg border border-line px-3 py-2"
        />
      </label>
      {place.isError && (
        <p role="alert" className="text-sm text-red-700">
          {place.error instanceof ApiError ? place.error.message : 'Could not place the order'}
        </p>
      )}
      {missing && <p className="text-sm text-muted">{missing}</p>}
      <Button onClick={submit} busy={place.isPending} disabled={!!missing}>
        Place order
      </Button>
    </div>
  );
}
