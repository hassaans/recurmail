import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import robots from "../app/robots";
import sitemap from "../app/sitemap";
import { GuidePage } from "../components/GuidePage";
import {
  ALL_GUIDE_SUMMARIES,
  ALL_GUIDES,
  buildGuideMetadata,
  buildGuideStructuredData,
  DYNAMIC_GUIDES,
  getDynamicGuide,
  getGuideSummariesBySlugs,
} from "../lib/guides";
import { SITE_URL } from "../lib/site";

type HowTo = { name: string; step: Array<{ name?: string; text: string }> };
type FaqPage = {
  mainEntity: Array<{ name: string; acceptedAnswer: { text: string } }>;
};

const decode = (html: string) =>
  html
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

/** The JSON-LD a guide page emits, and the text a visitor sees on it. */
function renderGuide(guide: (typeof ALL_GUIDES)[number]) {
  const html = renderToStaticMarkup(createElement(GuidePage, { guide }));
  const script = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/;
  const jsonLd = JSON.parse(decode(html.match(script)?.[1] ?? ""));
  const visible = html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/g, "")
    .split(/<[^>]+>/)
    .map((text) => decode(text).trim())
    .filter(Boolean);
  const find = (type: string) =>
    jsonLd["@graph"].find((entry: { "@type": string }) => {
      return entry["@type"] === type;
    });
  return {
    visible,
    howTo: find("HowTo") as HowTo | undefined,
    faqPage: find("FAQPage") as FaqPage | undefined,
  };
}

describe("SEO guides catalog", () => {
  it("lists every guide in catalog order", () => {
    expect(ALL_GUIDE_SUMMARIES.map((g) => g.slug)).toEqual([
      "recurring-email-gmail",
      "gmail-recurring-email-extension-alternative",
      "free-boomerang-alternative-gmail",
      "free-right-inbox-alternative-gmail",
      "recurring-emails-for-gmail-alternative",
      "recurring-email-gmail-iphone-android",
      "monthly-rent-reminder-email-gmail",
      "monthly-invoice-follow-up-email-gmail",
      "weekly-status-update-email-gmail",
    ]);
  });

  it("ensures every guide has unique title, description, canonical, valid JSON-LD, and valid related links", () => {
    const titles = new Set<string>();
    const descriptions = new Set<string>();
    const allSlugs = new Set(ALL_GUIDE_SUMMARIES.map((g) => g.slug));

    for (const guide of ALL_GUIDES) {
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

      for (const rel of guide.relatedSlugs) {
        expect(allSlugs.has(rel)).toBe(true);
        expect(rel).not.toBe(guide.slug);
      }
      expect(getGuideSummariesBySlugs(guide.relatedSlugs)).toHaveLength(
        guide.relatedSlugs.length,
      );
    }
  });

  it("serves the dynamic guides by slug, each with steps and questions", () => {
    for (const guide of DYNAMIC_GUIDES) {
      expect(getDynamicGuide(guide.slug)).toBe(guide);
      expect(guide.steps?.length).toBeGreaterThan(0);
      expect(guide.faqs.length).toBeGreaterThan(0);
    }
  });

  it.each(ALL_GUIDES.map((guide) => [guide.slug, guide] as const))(
    "emits HowTo and FAQ data that matches the visible text on %s",
    (_slug, guide) => {
      const { visible, howTo, faqPage } = renderGuide(guide);

      expect(howTo?.step ?? []).toHaveLength(guide.steps?.length ?? 0);
      expect(faqPage?.mainEntity ?? []).toHaveLength(guide.faqs.length);

      const marked = [
        ...(howTo ? [howTo.name] : []),
        ...(howTo?.step.flatMap(({ name, text }) =>
          name ? [name, text] : [text],
        ) ?? []),
        ...(faqPage?.mainEntity.flatMap(({ name, acceptedAnswer }) => [
          name,
          acceptedAnswer.text,
        ]) ?? []),
      ];
      expect(marked.length).toBeGreaterThan(0);
      for (const text of marked) expect(visible).toContain(text);
    },
  );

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

  it("lists the homepage, guides hub, every guide, and the legal pages in sitemap.xml", () => {
    const entries = sitemap();
    const urls = entries.map((entry) => entry.url);
    expect(urls).toContain(SITE_URL);
    expect(urls).toContain(`${SITE_URL}/guides`);
    for (const guide of ALL_GUIDE_SUMMARIES) {
      expect(urls).toContain(`${SITE_URL}/guides/${guide.slug}`);
    }
    expect(urls).toContain(`${SITE_URL}/privacy`);
    expect(urls).toContain(`${SITE_URL}/terms`);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls).toHaveLength(ALL_GUIDE_SUMMARIES.length + 4);
  });

  it("points robots.txt at the sitemap", () => {
    expect(robots().sitemap).toBe(`${SITE_URL}/sitemap.xml`);
  });
});
