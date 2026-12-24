import type { MetadataRoute } from "next";
import { buildSitemap } from "@/lib/publicPages";
import { getRequestOrigin } from "@/lib/site-url";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return buildSitemap(await getRequestOrigin());
}
