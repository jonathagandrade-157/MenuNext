import type { MetadataRoute } from "next";
import { buildRobots } from "@/lib/publicPages";
import { getRequestOrigin } from "@/lib/site-url";

export default async function robots(): Promise<MetadataRoute.Robots> {
  return buildRobots(await getRequestOrigin());
}
