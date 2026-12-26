/** JON-202: monta a sacola a partir de um pedido anterior, com o cardápio de AGORA. Puro, testável sem banco. */
import { BAG_ITEM_QUANTITY_MAX, createBagItem, validateGroupSelection, type BagAddonGroupForSelection, type BagItem, type BagSelectedAddon } from "@/lib/bag";
import { formatCurrencyBRL } from "@/lib/store";

export type RepeatOrderLine = {
  product_id: string | null;
  product_name: string;
  unit_price: number;
  quantity: number;
  observation: string | null;
  addons: { addon_id: string | null; addon_name: string; unit_price: number }[];
  /** Meio a meio (JON-204). */
  flavor_ids?: string[];
};

/** Produto à venda agora, já só com grupos ativos e adicionais disponíveis. */
export type RepeatProduct = {
  id: string;
  name: string;
  price: number;
  imageUrl: string | null;
  groups: BagAddonGroupForSelection[];
};

export function rebuildBag(lines: RepeatOrderLine[], products: RepeatProduct[]): { items: BagItem[]; notes: string[] } {
  const byId = new Map(products.map((p) => [p.id, p]));
  const items: BagItem[] = [];
  const notes = new Set<string>();
  const changed = (name: string, before: number, now: number) => {
    if (Math.round(before * 100) !== Math.round(now * 100)) {
      notes.add(`${name}: o preço mudou de ${formatCurrencyBRL(before)} para ${formatCurrencyBRL(now)}.`);
    }
  };

  for (const line of lines) {
    // repetir só o primeiro sabor venderia outra pizza
    if (line.flavor_ids?.length) {
      notes.add(`${line.product_name} ficou de fora: monte os sabores de novo no cardápio.`);
      continue;
    }
    const product = line.product_id ? byId.get(line.product_id) : undefined;
    if (!product) {
      notes.add(`${line.product_name} não está disponível e ficou de fora.`);
      continue;
    }
    const selected: BagSelectedAddon[] = [];
    const missing: string[] = [];
    for (const old of line.addons) {
      const group = product.groups.find((g) => g.addons.some((a) => a.id === old.addon_id));
      const addon = group?.addons.find((a) => a.id === old.addon_id);
      if (!group || !addon) {
        missing.push(old.addon_name);
        continue;
      }
      selected.push({ groupId: group.id, addonId: addon.id, name: addon.name, price: addon.price });
      changed(addon.name, Number(old.unit_price), addon.price);
    }
    // As regras de hoje valem: grupo que virou obrigatório ou mudou de limite pede nova escolha.
    const invalid = product.groups.some(
      (group) => !validateGroupSelection(group, selected.filter((a) => a.groupId === group.id).map((a) => a.addonId)).ok
    );
    if (invalid) {
      notes.add(`${product.name} ficou de fora: os adicionais mudaram, escolha de novo no cardápio.`);
      continue;
    }
    for (const name of missing) notes.add(`${name} não está disponível e ficou de fora de ${product.name}.`);
    changed(product.name, Number(line.unit_price), product.price);

    const item = createBagItem({
      productId: product.id,
      name: product.name,
      basePrice: product.price,
      imageUrl: product.imageUrl,
      quantity: line.quantity,
      observation: line.observation ?? "",
      selectedAddons: selected,
    });
    const twin = items.find((i) => i.key === item.key);
    if (twin) {
      const quantity = Math.min(BAG_ITEM_QUANTITY_MAX, twin.quantity + item.quantity);
      twin.subtotal = (twin.subtotal / twin.quantity) * quantity;
      twin.quantity = quantity;
    } else {
      items.push(item);
    }
  }
  return { items, notes: [...notes] };
}
