import { callPublicRpc } from "@/lib/publicRpc";
import { courierAddress, isUuid, type CourierDelivery } from "@/lib/courier";

export type CourierRun = { courierName: string; restaurantName: string; deliveries: CourierDelivery[] };

type Row = {
  courier_name: string;
  restaurant_name: string;
  order_id: string;
  order_number: number;
  status: string;
  customer_name: string;
  customer_phone: string;
  street: string | null;
  number: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
  reference: string | null;
  payment_method: string;
  change_for: number | string | null;
  total: number | string;
  observation: string | null;
};

/** Só no servidor. null: link encerrado, inexistente ou migration não aplicada. */
export async function getCourierRun(token: string): Promise<CourierRun | null> {
  if (!isUuid(token)) return null;
  const { data } = await callPublicRpc<Row[]>("get_courier_deliveries", { p_token: token });
  const rows = data ?? [];
  if (rows.length === 0) return null;
  return {
    courierName: rows[0].courier_name,
    restaurantName: rows[0].restaurant_name,
    deliveries: rows.map((r) => ({
      orderId: r.order_id,
      orderNumber: r.order_number,
      status: r.status,
      customerName: r.customer_name,
      customerPhone: r.customer_phone,
      address: courierAddress(r),
      reference: r.reference,
      paymentMethod: r.payment_method,
      changeFor: r.change_for === null ? null : Number(r.change_for),
      total: Number(r.total),
      observation: r.observation,
    })),
  };
}
