import type { Metadata } from "next";
import { guideBaseStyles } from "../../../components/GuidePage";
import styles from "../../../components/GuidePage.module.css";
import { SiteFooter } from "../../../components/SiteFooter";
import { SiteHeader } from "../../../components/SiteHeader";
import {
  buildGuideStructuredData,
  getGuideSummariesBySlugs,
  SITE_URL,
} from "../../../lib/guides";

const pageUrl = `${SITE_URL}/guides/gmail-recurring-email-extension-alternative`;
const description =
  "Compare a free Gmail recurring email extension alternative with browser add-ons, and learn what to check before connecting an account.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Free Gmail Recurring Email Extension Alternative | RecurMail",
  description,
  alternates: { canonical: pageUrl },
  openGraph: {
    type: "article",
    siteName: "RecurMail",
    title: "Free Gmail Recurring Email Extension Alternative | RecurMail",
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
    title: "Free Gmail Recurring Email Extension Alternative | RecurMail",
    description,
    images: [`${SITE_URL}/opengraph-image`],
  },
};

const structuredData = buildGuideStructuredData({
  slug: "gmail-recurring-email-extension-alternative",
  h1: "A free alternative to Gmail recurring email extensions",
  metaDescription: description,
  faqs: [
    {
      question:
        "Why use a web app instead of a Chrome extension for recurring Gmail emails?",
      answer:
        "A web app works on desktop, iPhone, and Android without injecting buttons into Gmail, keeps sending when your browser or laptop is off, and does not break when Gmail updates its UI.",
    },
    {
      question: "Does RecurMail have a 3-email cap or add branding to emails?",
      answer:
        "No. RecurMail is free with no paid tiers, no 3-email free cap, and zero promotional branding or watermarks added to your outgoing emails.",
    },
  ],
});

const related = getGuideSummariesBySlugs([
  "recurring-emails-for-gmail-alternative",
  "free-boomerang-alternative-gmail",
  "free-right-inbox-alternative-gmail",
]);

export default function GmailExtensionAlternativeGuide() {
  return (
    <>
      <style>{guideBaseStyles}</style>
      <a className={styles.skipLink} href="#main">
        Skip to content
      </a>
      <SiteHeader variant="guide" relatedGuide="extension" />
      <main id="main" className={`${styles.guide} ${styles.wrap}`}>
        <article>
          <nav className={styles.breadcrumb} aria-label="Breadcrumb">
            <a href="/">Home</a>
            <span aria-hidden="true">/</span>
            <a href="/guides">Guides</a>
            <span aria-hidden="true">/</span>
            <span aria-current="page">Extension alternative</span>
          </nav>
          <header className={styles.guideHeader}>
            <span className={styles.eyebrow}>Gmail guide</span>
            <h1>A free alternative to Gmail recurring email extensions</h1>
            <p className={styles.lead}>
              A browser extension can add repeat scheduling to the Gmail screen.
              A separate service can manage schedules outside the browser and
              send from your Gmail account—with no 3-email cap and zero branding
              in your emails.
            </p>
          </header>
          <div className={styles.guideContent}>
            <section className={styles.section} aria-labelledby="compare-title">
              <h2 id="compare-title">What to compare before choosing</h2>
              <p>
                Check where schedules are stored, whether your computer must
                stay open, which Google permissions the tool requests, whether
                the free tier caps you at 3 recurring emails or appends a
                branding tagline, and how it handles time zones and failed
                sends. Those details affect how a schedule behaves after setup.
              </p>
              <p>
                An extension works in the browser where you installed it. A
                service such as RecurMail runs scheduled sends on its servers,
                so your browser and phone can be off when an email is due.
              </p>
            </section>
            <section
              className={styles.section}
              aria-labelledby="permissions-title"
            >
              <h2 id="permissions-title">Review Gmail permissions</h2>
              <p>
                Before connecting any tool, read the Google permissions screen.
                A service that only sends scheduled email should not need access
                to read your inbox, drafts, or contacts. You can remove an
                app&apos;s access later from your Google account settings.
              </p>
              <div className={styles.note}>
                <p>
                  RecurMail requests permission to send email on your behalf. It
                  cannot read your inbox, sent mail, drafts, or contacts.
                  Scheduled messages appear in your Sent folder with zero
                  promotional footer.
                </p>
              </div>
            </section>
            <section className={styles.section} aria-labelledby="which-title">
              <h2 id="which-title">Which option fits your workflow?</h2>
              <ul className={styles.list}>
                <li>
                  Choose an extension if you want scheduling controls inside
                  Gmail and are comfortable relying on a browser add-on.
                </li>
                <li>
                  Choose a separate service if schedules should keep running
                  when your devices are off, if you want to avoid 3-email caps
                  and promotional footers, or if you want to manage schedules
                  from a phone.
                </li>
                <li>
                  Use Gmail Schedule send for a single message that should go
                  out later once.
                </li>
              </ul>
            </section>

            <section className={styles.ctaCard} aria-labelledby="guide-cta">
              <h2 id="guide-cta">
                Skip the extension — schedule recurring Gmail emails free
              </h2>
              <p>
                Works in any desktop or phone browser, adds zero branding to
                your emails, and is open source under GNU AGPL-3.0.
              </p>
              <div className={styles.ctaActions}>
                <a
                  className={styles.ctaPrimary}
                  href="/auth/signin"
                  data-track="cta_click"
                  data-track-location="guide"
                  data-track-label="create_free_account_extension_alternative"
                >
                  Create free account
                </a>
                <a
                  className={styles.ctaSecondary}
                  href="/#how-it-works"
                  data-track="cta_click"
                  data-track-location="guide"
                  data-track-label="features_and_privacy"
                >
                  See RecurMail&apos;s features and privacy details
                </a>
              </div>
            </section>

            <section className={styles.section} aria-labelledby="learn-title">
              <h2 id="learn-title">Compare specific Gmail tools</h2>
              <div className={styles.relatedGrid}>
                {related.map((item) => (
                  <a
                    key={item.slug}
                    className={styles.relatedCard}
                    href={`/guides/${item.slug}`}
                  >
                    <span className={styles.relatedCat}>{item.category}</span>
                    <h3>{item.shortTitle}</h3>
                    <p>{item.shortDescription}</p>
                  </a>
                ))}
              </div>
              <p style={{ marginTop: "16px" }}>
                Read{" "}
                <a
                  className={styles.textLink}
                  href="/guides/recurring-email-gmail"
                >
                  how to send recurring email in Gmail
                </a>{" "}
                or{" "}
                <a className={styles.textLink} href="/guides">
                  browse all Gmail guides &rarr;
                </a>
              </p>
            </section>
          </div>
          <script type="application/ld+json">
            {JSON.stringify(structuredData).replace(/</g, "\\u003c")}
          </script>
        </article>
      </main>
      <SiteFooter variant="marketing" />
    </>
  );
}
