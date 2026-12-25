import { createClient } from "@/lib/supabase/server";
import { getPublicRestaurantBySlug } from "@/lib/store";
import { buildGeocodableAddress, haversineDistanceKm, needsRestaurantLocation } from "@/lib/delivery";
import { geocodeAddress, isGeocodingConfigured } from "@/lib/geocoding";

export type DeliveryAddressInputForQuote = {
  street: string;
  number: string;
  neighborhood: string;
  city: string;
  state: string;
  zip: string;
};

type DistanceResolution = { ok: true; distanceKm: number | null } | { ok: false; message: string; overBudget?: true };

/**
 * Resolve a distância (em km) entre o restaurante e o endereço do cliente,
 * SÓ quando isso realmente importa (raio máximo configurado OU método "por
 * km") — evita geocodificar (chamada externa) no caso comum de taxa fixa
 * sem raio, que continua funcionando exatamente como antes desta fase.
 * Usada pela cotação da tela (getCheckoutQuoteAction) e por submitOrderAction,
 * para nunca duplicar a decisão "preciso calcular distância?" em dois lugares.
 */
async function resolveDeliveryDistanceKm(
  slug: string,
  address: DeliveryAddressInputForQuote,
  allowGeocoding?: () => Promise<boolean>
): Promise<DistanceResolution> {
  const supabase = await createClient();
  const restaurant = await getPublicRestaurantBySlug(supabase, slug);
  // Loja não encontrada/indisponível: deixa a RPC create_order recusar com
  // a mensagem de sempre, em vez de duplicar essa checagem aqui.
  if (!restaurant) return { ok: true, distanceKm: null };

  const needsDistance = needsRestaurantLocation({
    serviceDelivery: restaurant.service_delivery,
    method: restaurant.delivery_fee_method,
    radiusKm: restaurant.delivery_radius_km,
  });
  if (!needsDistance) return { ok: true, distanceKm: null };

  if (restaurant.latitude === null || restaurant.longitude === null) {
    return {
      ok: false,
      message: "Esta loja ainda não concluiu a configuração de localização para cálculo de frete. Tente novamente mais tarde.",
    };
  }

  // Só conta quem vai mesmo chamar o mapa; sem chave, geocodeAddress não chama nada.
  if (allowGeocoding && isGeocodingConfigured() && !(await allowGeocoding())) {
    return { ok: false, message: "", overBudget: true };
  }

  const geocoded = await geocodeAddress(buildGeocodableAddress(address));
  if (!geocoded.ok) {
    return {
      ok: false,
      message: "Não foi possível calcular a distância de entrega para este endereço. Verifique os dados e tente novamente.",
    };
  }

  const distanceKm = haversineDistanceKm({ lat: restaurant.latitude, lng: restaurant.longitude }, geocoded.point);
  return { ok: true, distanceKm };
}

export type ResolvedDeliveryDistance = DistanceResolution;

/** Exportado para submitOrderAction reaproveitar a mesma resolução, sem
 * duplicar a decisão de quando geocodificar. */
export async function resolveDeliveryDistanceForOrder(
  slug: string,
  address: DeliveryAddressInputForQuote,
  /** Teto de chamadas ao mapa de quem consulta; o checkout não passa nenhum. */
  allowGeocoding?: () => Promise<boolean>
): Promise<ResolvedDeliveryDistance> {
  return resolveDeliveryDistanceKm(slug, address, allowGeocoding);
}
