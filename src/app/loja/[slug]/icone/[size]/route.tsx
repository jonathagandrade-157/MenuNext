import { ImageResponse } from "next/og";
import sharp from "sharp";
import { DEFAULT_THEME_COLOR, isStoreIconVariant } from "@/lib/pwa";
import { getPublicAssetUrl } from "@/lib/storage/assets";
import { getCachedPublicRestaurant } from "@/lib/storeRestaurant";
import { createClient } from "@/lib/supabase/server";

const HEADERS = { "Content-Type": "image/png", "Cache-Control": "public, max-age=3600" };

/** Ícone da loja em PNG (o iPhone não aceita o WebP do logo). Sem logo, a inicial do nome sobre a cor da loja. */
export async function GET(_request: Request, ctx: RouteContext<"/loja/[slug]/icone/[size]">) {
  const { slug, size: variant } = await ctx.params;
  if (!isStoreIconVariant(variant)) return new Response("Not found", { status: 404 });
  const restaurant = await getCachedPublicRestaurant(slug);
  if (!restaurant || restaurant.subscription_blocked) return new Response("Not found", { status: 404 });

  const maskable = variant === "maskable";
  const size = maskable ? 512 : Number(variant);

  if (restaurant.logo_path) {
    const supabase = await createClient();
    try {
      const response = await fetch(getPublicAssetUrl(supabase, restaurant.logo_path));
      if (response.ok) {
        // maskable: o sistema pode cortar as bordas; o logo fica na área segura (80%).
        const inner = maskable ? Math.round(size * 0.8) : size;
        const margin = Math.round((size - inner) / 2);
        const png = await sharp(Buffer.from(await response.arrayBuffer()))
          .resize(inner, inner, { fit: "contain", background: "#ffffff" })
          .flatten({ background: "#ffffff" })
          .extend({ top: margin, bottom: size - inner - margin, left: margin, right: size - inner - margin, background: "#ffffff" })
          .png()
          .toBuffer();
        return new Response(new Uint8Array(png), { headers: HEADERS });
      }
    } catch {
      // logo ilegível ou fora do ar: cai na inicial.
    }
  }

  const initial = [...restaurant.name.trim()][0]?.toLocaleUpperCase("pt-BR") ?? "M";
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: restaurant.theme_primary_color || DEFAULT_THEME_COLOR,
          color: "#ffffff",
          fontSize: Math.round(size * (maskable ? 0.45 : 0.56)),
          fontWeight: 700,
        }}
      >
        {initial}
      </div>
    ),
    { width: size, height: size, headers: HEADERS }
  );
}
