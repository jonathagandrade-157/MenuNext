import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { OrderDeliveryAddress } from "./OrderDeliveryAddress";

// JON-118: depois de encerrado, o link público do pedido só traz o bairro; a tela não pode mostrar campos vazios.

const full = {
  delivery_street: "Rua Sintética",
  delivery_number: "10",
  delivery_complement: "ap 2",
  delivery_neighborhood: "Centro",
  delivery_city: "São Paulo",
  delivery_state: "SP",
  delivery_reference: "portão azul",
};
const closed = { ...full, delivery_street: null, delivery_number: null, delivery_complement: null, delivery_city: null, delivery_state: null, delivery_reference: null };
const text = (order: typeof full | typeof closed) => renderToStaticMarkup(<OrderDeliveryAddress order={order} />).replace(/<[^>]+>/g, "\n").replace(/\n+/g, "\n").trim();

describe("endereço no link do pedido", () => {
  it("em andamento mostra o endereço completo", () => {
    const shown = text(full).replace(/\n/g, "");
    expect(shown).toContain("Rua Sintética, 10 - ap 2");
    expect(shown).toContain("Centro — São Paulo/SP");
    expect(shown).toContain("Referência: portão azul");
  });

  it("encerrado mostra só o bairro, sem vírgula nem traço soltos", () => {
    expect(text(closed).replace(/\n/g, "")).toBe("Entrega no bairro Centro.");
  });
});
