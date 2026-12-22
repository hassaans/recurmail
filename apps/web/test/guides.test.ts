import { describe, expect, it } from "vitest";
import sitemap from "../app/sitemap";
import {
  ALL_GUIDE_SUMMARIES,
  buildGuideMetadata,
  buildGuideStructuredData,
  DYNAMIC_GUIDES,
  getDynamicGuide,
  getGuideSummariesBySlugs,
  SITE_URL,
} from "../lib/guides";

describe("SEO guides catalog", () => {
  it("defines all 7 new high-intent comparison, mobile, and use-case pages", () => {
    expect(DYNAMIC_GUIDES.map((g) => g.slug)).toEqual([
      "free-boomerang-alternative-gmail",
      "free-right-inbox-alternative-gmail",
      "recurring-emails-for-gmail-alternative",
      "recurring-email-gmail-iphone-android",
      "monthly-rent-reminder-email-gmail",
      "monthly-invoice-follow-up-email-gmail",
      "weekly-status-update-email-gmail",
    ]);
    expect(ALL_GUIDE_SUMMARIES).toHaveLength(9);
  });

  it("ensures every dynamic guide has unique title, description, canonical, valid JSON-LD, and valid related links", () => {
    const titles = new Set<string>();
    const descriptions = new Set<string>();
    const allSlugs = new Set(ALL_GUIDE_SUMMARIES.map((g) => g.slug));

    for (const guide of DYNAMIC_GUIDES) {
      expect(getDynamicGuide(guide.slug)).toBe(guide);
      expect(titles.has(guide.metaTitle)).toBe(false);
      expect(descriptions.has(guide.metaDescription)).toBe(false);
      titles.add(guide.metaTitle);
      descriptions.add(guide.metaDescription);

      const meta = buildGuideMetadata(guide);
      expect(meta.alternates?.canonical).toBe(
        `${SITE_URL}/guides/${guide.slug}`,
      );
      expect(meta.title).toBe(guide.metaTitle);
      expect(meta.description).toBe(guide.metaDescription);

      const jsonLd = buildGuideStructuredData(guide);
      const types = jsonLd["@graph"].map((entry) => entry["@type"]);
      expect(types).toContain("BreadcrumbList");
      expect(types).toContain("Article");
      expect(types).toContain("HowTo");
      expect(types).toContain("FAQPage");

      for (const rel of guide.relatedSlugs) {
        expect(allSlugs.has(rel)).toBe(true);
        expect(rel).not.toBe(guide.slug);
      }
      expect(getGuideSummariesBySlugs(guide.relatedSlugs)).toHaveLength(
        guide.relatedSlugs.length,
      );
    }
  });

  it("includes copy-paste templates on all three use-case pages", () => {
    for (const slug of [
      "monthly-rent-reminder-email-gmail",
      "monthly-invoice-follow-up-email-gmail",
      "weekly-status-update-email-gmail",
    ]) {
      const guide = getDynamicGuide(slug);
      expect(guide?.templates?.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("lists homepage, guides hub, and all 9 guides in sitemap.xml", () => {
    const entries = sitemap();
    const urls = entries.map((entry) => entry.url);
    expect(urls).toContain(SITE_URL);
    expect(urls).toContain(`${SITE_URL}/guides`);
    for (const guide of ALL_GUIDE_SUMMARIES) {
      expect(urls).toContain(`${SITE_URL}/guides/${guide.slug}`);
    }
    expect(urls).toHaveLength(11);
  });
});
