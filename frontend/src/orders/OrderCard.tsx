import { useState } from "react";
import { OrderDetails } from "./OrderDetails";
import type { CustomerOrder } from "./types";

type OrderCardProps = {
  order: CustomerOrder;
  onTrackClick?: (orderId: string) => void;
  onConfirmReceived?: (orderId: string) => void;
  receiptPending?: boolean;
  onBuyAgain?: (order: CustomerOrder) => void;
  buyAgainPending?: boolean;
};

export function OrderCard({
  order,
  onTrackClick,
  onConfirmReceived,
  receiptPending = false,
  onBuyAgain,
  buyAgainPending = false,
}: OrderCardProps) {
  const [isExpanded, setIsExpanded] = useState(false);

  const handleTrackClick = () => onTrackClick?.(order.id);
  const handleConfirmReceivedClick = () => onConfirmReceived?.(order.id);

  const displayDate = new Date(order.date).toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  return (
    <article className="overflow-hidden rounded-2xl border border-border bg-white shadow-[0_3px_12px_rgba(0,0,0,0.06)]">
      <button
        type="button"
        aria-expanded={isExpanded}
        onClick={() => setIsExpanded((expanded) => !expanded)}
        className="block w-full px-5 py-5 text-left transition hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-accent-ink sm:px-6"
      >
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-muted">Order</p>
            <h2 className="mt-1 text-lg font-extrabold text-ink">#{order.id.slice(0, 8).toUpperCase()}</h2>
            <p className="mt-1 text-sm text-muted">Placed {displayDate}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-accent-soft px-3 py-1.5 text-xs font-bold capitalize text-accent-ink">
              {order.status.replaceAll("_", " ")}
            </span>
            <span aria-hidden="true" className="ml-1 text-lg text-muted">{isExpanded ? "−" : "+"}</span>
          </div>
        </div>

      </button>

      <div className="px-5 pb-5 sm:px-6">
        <ul className="space-y-1 border-t border-border pt-4 text-sm text-muted">
          {order.items.map((item) => (
            <li key={item.order_item_id} className="flex justify-between gap-4">
              <span>{item.productName} <span className="text-muted">× {item.quantity}</span></span>
              <span className="shrink-0">${(item.price_at_purchase * item.quantity).toFixed(2)}</span>
            </li>
          ))}
        </ul>

        <div className="mt-4 flex justify-between gap-4 border-t border-border pt-4">
          <span className="text-sm font-bold text-muted">Grand total</span>
          <span className="font-extrabold text-ink">${order.grandTotal.toFixed(2)}</span>
        </div>
      </div>

      {(order.status === "out_for_delivery" || order.status === "delivered" || order.deliveryStatus === "delivered" || onBuyAgain) && (
        <div className="flex flex-wrap justify-end gap-3 border-t border-border px-5 py-4 sm:px-6">
          {onBuyAgain && order.items.length > 0 && (
            <button
              type="button"
              onClick={() => onBuyAgain(order)}
              disabled={buyAgainPending}
              className="rounded-full border border-border px-5 py-2 text-sm font-bold text-ink transition hover:bg-accent-soft disabled:cursor-wait disabled:opacity-60"
            >
              {buyAgainPending ? "Adding…" : "Buy again"}
            </button>
          )}
          {(order.status === "out_for_delivery" || order.status === "delivered") && (
            <button
              type="button"
              onClick={handleTrackClick}
              className="rounded-full border-2 border-ink px-5 py-2 text-sm font-bold text-ink transition hover:bg-ink hover:text-white"
            >
              Track Delivery
            </button>
          )}
          {order.deliveryStatus === "delivered" && order.status !== "completed" && (
            <button
              type="button"
              onClick={handleConfirmReceivedClick}
              disabled={receiptPending}
              className="rounded-full bg-accent px-5 py-2 text-sm font-bold text-on-accent transition hover:bg-accent-hover disabled:cursor-wait disabled:opacity-60"
            >
              {receiptPending ? "Confirming…" : "Order Received"}
            </button>
          )}
        </div>
      )}

      {isExpanded && <OrderDetails order={order} />}
    </article>
  );
}
