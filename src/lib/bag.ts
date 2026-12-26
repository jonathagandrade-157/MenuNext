/**
 * Sacola (bag) da loja pública — inteiramente client-side/local nesta fase
 * (nenhuma tabela de carrinho no banco). Este módulo é puro (testável sem
 * DOM/localStorage): monta itens, calcula subtotal e valida as regras dos
 * grupos de adicionais (min/max/required) a partir dos dados REAIS já
 * carregados do produto — nunca inventa regra nova.
 *
 * O preço calculado aqui é só visual, para a experiência da sacola. A
 * criação segura do pedido (fase futura) deve recalcular tudo no servidor a
 * partir dos preços reais em banco — nunca confiar no subtotal calculado no
 * cliente.
 */

export const BAG_ITEM_OBSERVATION_MAX_LENGTH = 200;
export const BAG_ITEM_QUANTITY_MAX = 99;

export type BagAddonGroupOption = {
  id: string;
  name: string;
  price: number;
};

/** Forma mínima de um grupo de adicionais necessária para validar a seleção — reaproveita AddonGroupWithAddons de tenant.ts na prática. */
export type BagAddonGroupForSelection = {
  id: string;
  name: string;
  min_selections: number;
  max_selections: number;
  is_required: boolean;
  addons: BagAddonGroupOption[];
};

export type BagSelectedAddon = { groupId: string; addonId: string; name: string; price: number };

export type BagItem = {
  key: string;
  productId: string;
  name: string;
  basePrice: number;
  imageUrl: string | null;
  quantity: number;
  observation: string;
  selectedAddons: BagSelectedAddon[];
  /** Meio a meio: os sabores além de `productId`. `basePrice` já é o preço pela regra, só para mostrar. */
  flavorIds?: string[];
  subtotal: number;
};

export type FieldValidation = { ok: true } | { ok: false; error: string };

export function validateBagItemQuantity(quantity: number): FieldValidation {
  if (!Number.isInteger(quantity)) return { ok: false, error: "A quantidade deve ser um número inteiro." };
  if (quantity < 1) return { ok: false, error: "A quantidade mínima é 1." };
  if (quantity > BAG_ITEM_QUANTITY_MAX) return { ok: false, error: `A quantidade máxima é ${BAG_ITEM_QUANTITY_MAX}.` };
  return { ok: true };
}

export function validateBagItemObservation(observation: string): FieldValidation {
  if (observation.length > BAG_ITEM_OBSERVATION_MAX_LENGTH) {
    return { ok: false, error: `A observação deve ter até ${BAG_ITEM_OBSERVATION_MAX_LENGTH} caracteres.` };
  }
  return { ok: true };
}

/**
 * Valida a seleção de UM grupo (quantos ids foram escolhidos) contra
 * min/max reais do grupo. is_required já implica min_selections >= 1 no
 * banco (Fase 2.3) — não precisa de tratamento especial aqui além do
 * min_selections em si.
 */
export function validateGroupSelection(group: BagAddonGroupForSelection, selectedAddonIds: string[]): FieldValidation {
  const count = selectedAddonIds.length;
  if (count > group.max_selections) {
    return {
      ok: false,
      error: `Escolha no máximo ${group.max_selections} ${group.max_selections === 1 ? "opção" : "opções"} em "${group.name}".`,
    };
  }
  if (count < group.min_selections) {
    return {
      ok: false,
      error: `Escolha pelo menos ${group.min_selections} ${group.min_selections === 1 ? "opção" : "opções"} em "${group.name}".`,
    };
  }
  return { ok: true };
}

/** Valida todos os grupos de uma vez — para o botão de decidir se pode habilitar "Adicionar à sacola". */
export function validateAllGroupsSelection(
  groups: BagAddonGroupForSelection[],
  selections: Record<string, string[]>
): FieldValidation {
  for (const group of groups) {
    const result = validateGroupSelection(group, selections[group.id] ?? []);
    if (!result.ok) return result;
  }
  return { ok: true };
}

export function calculateItemSubtotal(basePrice: number, selectedAddons: { price: number }[], quantity: number): number {
  const addonsTotal = selectedAddons.reduce((sum, addon) => sum + addon.price, 0);
  return (basePrice + addonsTotal) * quantity;
}

/**
 * Chave de identidade do item na sacola — dois itens do MESMO produto com
 * adicionais ou observação diferentes precisam de chaves diferentes (para
 * coexistirem como linhas separadas); a mesma combinação exata gera a
 * mesma chave (para permitir somar quantidade em vez de duplicar linha).
 */
export function buildBagItemKey(productId: string, selectedAddonIds: string[], observation: string, flavorIds: string[] = []): string {
  const sortedAddonIds = [...selectedAddonIds].sort();
  const product = [productId, ...[...flavorIds].sort()].join("+");
  return `${product}::${sortedAddonIds.join(",")}::${observation.trim()}`;
}

export function createBagItem(params: {
  productId: string;
  name: string;
  basePrice: number;
  imageUrl: string | null;
  quantity: number;
  observation: string;
  selectedAddons: BagSelectedAddon[];
  flavorIds?: string[];
}): BagItem {
  const { productId, name, basePrice, imageUrl, quantity, observation, selectedAddons, flavorIds } = params;
  const trimmedObservation = observation.trim();
  return {
    key: buildBagItemKey(
      productId,
      selectedAddons.map((a) => a.addonId),
      trimmedObservation,
      flavorIds
    ),
    productId,
    name,
    basePrice,
    imageUrl,
    quantity,
    observation: trimmedObservation,
    selectedAddons,
    ...(flavorIds?.length ? { flavorIds } : {}),
    subtotal: calculateItemSubtotal(basePrice, selectedAddons, quantity),
  };
}

/** O que ainda pode ser vendido, entre os ids que estão na sacola. `groupMin` traz só os grupos ativos. */
export type BagAvailability = { productIds: string[]; addonIds: string[]; groupMin: Record<string, number> };

export type BagItemProblem = {
  key: string;
  name: string;
  productGone: boolean;
  goneAddons: BagSelectedAddon[];
  /** Tirar o adicional deixaria um grupo abaixo do mínimo: o cliente precisa escolher de novo. */
  needsNewChoice: boolean;
};

/** Linhas da sacola que deixaram de poder ser vendidas. Só avisa: quem recusa de verdade é create_order. */
export function findBagProblems(items: BagItem[], availability: BagAvailability): BagItemProblem[] {
  const products = new Set(availability.productIds);
  const addons = new Set(availability.addonIds);
  return items.flatMap((item) => {
    const productGone = !products.has(item.productId) || (item.flavorIds ?? []).some((id) => !products.has(id));
    const goneAddons = item.selectedAddons.filter((a) => !addons.has(a.addonId));
    if (!productGone && goneAddons.length === 0) return [];
    const needsNewChoice = goneAddons.some(({ groupId }) => {
      const left = item.selectedAddons.filter((a) => a.groupId === groupId && addons.has(a.addonId)).length;
      return left < (availability.groupMin[groupId] ?? 0);
    });
    return [{ key: item.key, name: item.name, productGone, goneAddons, needsNewChoice }];
  });
}

/** Mesma linha sem os adicionais informados, com chave e subtotal recalculados. */
export function removeAddonsFromBagItem(item: BagItem, addonIds: string[]): BagItem {
  const gone = new Set(addonIds);
  return createBagItem({ ...item, selectedAddons: item.selectedAddons.filter((a) => !gone.has(a.addonId)) });
}
