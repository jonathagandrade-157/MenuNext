type Address = {
  delivery_street: string | null;
  delivery_number: string | null;
  delivery_complement: string | null;
  delivery_neighborhood: string | null;
  delivery_city: string | null;
  delivery_state: string | null;
  delivery_reference: string | null;
};

/** Endereço no link público do pedido. Encerrado o pedido, o banco só devolve o bairro (get_public_order). */
export function OrderDeliveryAddress({ order }: { order: Address }) {
  if (!order.delivery_street) {
    return <p className="text-sm text-text-muted">Entrega no bairro {order.delivery_neighborhood}.</p>;
  }
  return (
    <p className="text-sm text-text-muted">
      {order.delivery_street}, {order.delivery_number}
      {order.delivery_complement ? ` - ${order.delivery_complement}` : ""}
      <br />
      {order.delivery_neighborhood} — {order.delivery_city}
      {order.delivery_state ? `/${order.delivery_state}` : ""}
      {order.delivery_reference && (
        <>
          <br />
          Referência: {order.delivery_reference}
        </>
      )}
    </p>
  );
}
