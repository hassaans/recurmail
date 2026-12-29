import type { MetadataRoute } from "next";
import { ALL_GUIDE_SUMMARIES, GUIDES_LAST_MODIFIED } from "../lib/guides";
import { SITE_URL } from "../lib/site";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: SITE_URL,
      lastModified: GUIDES_LAST_MODIFIED,
      changeFrequency: "monthly",
      priority: 1,
    },
    {
      url: `${SITE_URL}/guides`,
      lastModified: GUIDES_LAST_MODIFIED,
      changeFrequency: "monthly",
      priority: 0.8,
    },
    ...ALL_GUIDE_SUMMARIES.map((guide) => ({
      url: `${SITE_URL}/guides/${guide.slug}`,
      lastModified: GUIDES_LAST_MODIFIED,
      changeFrequency: "monthly" as const,
      priority: 0.7,
    })),
    ...["/privacy", "/terms"].map((path) => ({
      url: `${SITE_URL}${path}`,
      changeFrequency: "yearly" as const,
      priority: 0.3,
    })),
  ];
}
