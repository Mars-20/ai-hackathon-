import type { MetadataRoute } from "next";
import { getSiteUrl } from "@/lib/site-url";
import { guidePaths } from "@/lib/guides";
import { buildSitemapEntries } from "@/lib/seo-crawl";

export default function sitemap(): MetadataRoute.Sitemap {
  return buildSitemapEntries(getSiteUrl(), guidePaths());
}
