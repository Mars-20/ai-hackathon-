import { getSiteUrl } from "@/lib/site-url";
import { buildLlmsTxt } from "@/lib/seo-crawl";

export async function GET(): Promise<Response> {
  return new Response(buildLlmsTxt(getSiteUrl()), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
