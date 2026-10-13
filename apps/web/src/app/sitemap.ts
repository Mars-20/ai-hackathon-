import type { MetadataRoute } from "next";
import { getSiteUrl } from "@/lib/site-url";
import { buildSitemapEntries } from "@/lib/seo-crawl";

export default function sitemap(): MetadataRoute.Sitemap {
  return buildSitemapEntries(getSiteUrl());
}
