import { buildStoreManifest } from "@/lib/pwa";
import { getCachedPublicRestaurant } from "@/lib/storeRestaurant";

export async function GET(_request: Request, ctx: RouteContext<"/loja/[slug]/manifest.webmanifest">) {
  const { slug } = await ctx.params;
  const restaurant = await getCachedPublicRestaurant(slug);
  if (!restaurant || restaurant.subscription_blocked) return new Response("Not found", { status: 404 });

  return Response.json(
    buildStoreManifest({ name: restaurant.name, slug: restaurant.slug, themeColor: restaurant.theme_primary_color }),
    { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=300" } }
  );
}
