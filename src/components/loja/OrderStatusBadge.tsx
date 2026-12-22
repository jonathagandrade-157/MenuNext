"use client";

import { orderStatusLabel, type FulfillmentType, type OrderStatus } from "@/lib/orders";
import { useOrderStatusRealtime } from "@/lib/useOrderStatusRealtime";

export function OrderStatusBadgeLive({
  publicId,
  initialStatus,
  fulfillmentType,
}: {
  publicId: string;
  initialStatus: OrderStatus;
  fulfillmentType: FulfillmentType;
}) {
  const status = useOrderStatusRealtime(publicId, initialStatus);
  return (
    <span className="mt-1 rounded-full border border-emerald/20 bg-surface-card px-3 py-1 text-xs font-bold text-emerald">
      {orderStatusLabel(status, fulfillmentType) ?? status}
    </span>
  );
}
