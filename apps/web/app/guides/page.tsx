import type { Metadata } from "next";
import { guideBaseStyles } from "../../components/GuidePage";
import styles from "../../components/GuidePage.module.css";
import { SiteFooter } from "../../components/SiteFooter";
import { SiteHeader } from "../../components/SiteHeader";
import {
  ALL_GUIDE_SUMMARIES,
  GUIDES_LAST_MODIFIED,
  type GuideCategory,
} from "../../lib/guides";
import { SITE_URL } from "../../lib/site";

const pageUrl = `${SITE_URL}/guides`;
const description =
  "Guides, free competitor comparisons, and copy-paste templates for sending recurring emails from your own Gmail account with RecurMail.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Recurring Email in Gmail Guides & Templates | RecurMail",
  description,
  alternates: { canonical: pageUrl },
  openGraph: {
    type: "website",
    siteName: "RecurMail",
    title: "Recurring Email in Gmail Guides & Templates | RecurMail",
    description,
    url: pageUrl,
    images: [
      {
        url: `${SITE_URL}/opengraph-image`,
        width: 1200,
        height: 630,
        alt: "RecurMail sends recurring email from Gmail",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Recurring Email in Gmail Guides & Templates | RecurMail",
    description,
    images: [`${SITE_URL}/opengraph-image`],
  },
};

const groups: Array<{ category: GuideCategory; heading: string }> = [
  { category: "Getting started", heading: "Getting started with Gmail" },
  { category: "Comparisons", heading: "Free alternatives & comparisons" },
  { category: "Templates", heading: "Copy-paste recurring email templates" },
];

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "RecurMail", item: SITE_URL },
        { "@type": "ListItem", position: 2, name: "Guides", item: pageUrl },
      ],
    },
    {
      "@type": "CollectionPage",
      name: "Recurring Email in Gmail Guides & Templates",
      description,
      url: pageUrl,
      dateModified: GUIDES_LAST_MODIFIED.toISOString().slice(0, 10),
      mainEntity: {
        "@type": "ItemList",
        itemListElement: ALL_GUIDE_SUMMARIES.map((guide, index) => ({
          "@type": "ListItem",
          position: index + 1,
          name: guide.shortTitle,
          url: `${SITE_URL}/guides/${guide.slug}`,
        })),
      },
    },
  ],
};

export default function GuidesIndexPage() {
  return (
    <>
      <style>{guideBaseStyles}</style>
      <a className={styles.skipLink} href="#main">
        Skip to content
      </a>
      <SiteHeader variant="guide" relatedGuide="extension" />
      <main id="main" className={`${styles.guide} ${styles.wrap}`}>
        <nav className={styles.breadcrumb} aria-label="Breadcrumb">
          <a href="/">Home</a>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Guides</span>
        </nav>

        <header className={styles.guideHeader}>
          <span className={styles.eyebrow}>Gmail guides</span>
          <h1>Recurring email guides and templates for Gmail</h1>
          <p className={styles.lead}>
            Honest comparisons with Gmail extensions, phone setup steps, and
            copy-paste templates you can schedule to send automatically from
            your own Gmail for free.
          </p>
        </header>

        {groups.map(({ category, heading }) => {
          const items = ALL_GUIDE_SUMMARIES.filter(
            (guide) => guide.category === category,
          );
          return (
            <section
              key={category}
              className={styles.hubGroup}
              aria-labelledby={`group-${category.toLowerCase().replace(/\s+/g, "-")}`}
            >
              <h2 id={`group-${category.toLowerCase().replace(/\s+/g, "-")}`}>
                {heading}
              </h2>
              <div className={styles.hubGrid}>
                {items.map((guide) => (
                  <a
                    key={guide.slug}
                    className={styles.relatedCard}
                    href={`/guides/${guide.slug}`}
                  >
                    <span className={styles.relatedCat}>{guide.category}</span>
                    <h3>{guide.shortTitle}</h3>
                    <p>{guide.shortDescription}</p>
                  </a>
                ))}
              </div>
            </section>
          );
        })}

        <section className={styles.ctaCard} aria-labelledby="hub-cta">
          <h2 id="hub-cta">Ready to automate a repeating Gmail email?</h2>
          <p>
            Free with no paid plans, no browser extension, zero branding in your
            emails, and Google-verified send-only access.
          </p>
          <div className={styles.ctaActions}>
            <a
              className={styles.ctaPrimary}
              href="/auth/signin"
              data-track="cta_click"
              data-track-location="guides_hub"
              data-track-label="create_free_account"
            >
              Create free account
            </a>
            <a className={styles.ctaSecondary} href="/#how-it-works">
              See how RecurMail works
            </a>
          </div>
        </section>

        <script type="application/ld+json">
          {JSON.stringify(structuredData).replace(/</g, "\\u003c")}
        </script>
      </main>
      <SiteFooter variant="marketing" />
    </>
  );
}
