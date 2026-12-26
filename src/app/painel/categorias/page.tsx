import { getCategories, getCategoryProductCounts, requireOwnerPage } from "@/lib/tenant";
import { CategoriasClient } from "@/components/painel/categorias/CategoriasClient";
import type { HalfRule } from "@/lib/halfAndHalf";

export default async function CategoriasPage() {
  // Categorias são do OWNER (P1-02): STAFF volta para /painel.
  const { supabase, restaurant } = await requireOwnerPage();

  const [categories, productCounts, half] = await Promise.all([
    getCategories(supabase, restaurant.id),
    getCategoryProductCounts(supabase, restaurant.id),
    supabase.from("category_half_rules").select("category_id, max_flavors, price_rule").eq("restaurant_id", restaurant.id),
  ]);
  // erro = migration ainda não aplicada: a tela segue sem o campo
  const halfRules = half.error ? null : Object.fromEntries((half.data ?? []).map((r) => [r.category_id as string, r as HalfRule]));

  return <CategoriasClient initialCategories={categories} productCounts={productCounts} storeSlug={restaurant.slug} halfRules={halfRules} />;
}
