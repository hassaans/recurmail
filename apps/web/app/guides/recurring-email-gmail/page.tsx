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

const pageUrl = `${SITE_URL}/guides/recurring-email-gmail`;
const description =
  "Learn what Gmail's Schedule send can do, where it falls short for repeat messages, and how to send recurring email from your Gmail account.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "How to Send Recurring Email in Gmail | RecurMail",
  description,
  alternates: { canonical: pageUrl },
  openGraph: {
    type: "article",
    siteName: "RecurMail",
    title: "How to Send Recurring Email in Gmail | RecurMail",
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
    title: "How to Send Recurring Email in Gmail | RecurMail",
    description,
    images: [`${SITE_URL}/opengraph-image`],
  },
};

const structuredData = buildGuideStructuredData({
  slug: "recurring-email-gmail",
  h1: "How to send recurring email in Gmail",
  metaDescription: description,
  stepsHeading: "Set up an email that repeats",
  steps: [
    {
      name: "Connect your Gmail account",
      text: "Connect the Gmail account the email should come from. RecurMail only asks for send permission and cannot read your inbox.",
    },
    {
      name: "Write the email",
      text: "Add the recipients, subject, and message you want to send.",
    },
    {
      name: "Pick a repeat pattern",
      text: "Choose daily, weekly, monthly, or custom timing along with your time zone.",
    },
    {
      name: "Review next send times and save",
      text: "Check the next send dates, optionally send yourself a test email, and save the schedule.",
    },
  ],
});

const related = getGuideSummariesBySlugs([
  "recurring-email-gmail-iphone-android",
  "monthly-rent-reminder-email-gmail",
  "free-boomerang-alternative-gmail",
]);

export default function RecurringEmailGmailGuide() {
  return (
    <>
      <style>{guideBaseStyles}</style>
      <a className={styles.skipLink} href="#main">
        Skip to content
      </a>
      <SiteHeader variant="guide" relatedGuide="gmail" />
      <main id="main" className={`${styles.guide} ${styles.wrap}`}>
        <article>
          <nav className={styles.breadcrumb} aria-label="Breadcrumb">
            <a href="/">Home</a>
            <span aria-hidden="true">/</span>
            <a href="/guides">Guides</a>
            <span aria-hidden="true">/</span>
            <span aria-current="page">
              How to send recurring email in Gmail
            </span>
          </nav>
          <header className={styles.guideHeader}>
            <span className={styles.eyebrow}>Gmail guide</span>
            <h1>How to send recurring email in Gmail</h1>
            <p className={styles.lead}>
              Gmail can send a message later once. To repeat the same email
              weekly or monthly, use a recurring email tool that sends through
              your Gmail account.
            </p>
          </header>
          <div className={styles.guideContent}>
            <section
              className={styles.section}
              aria-labelledby="schedule-send-title"
            >
              <h2 id="schedule-send-title">What Gmail Schedule send does</h2>
              <p>
                Gmail&apos;s Schedule send lets you choose a future date and
                time for one message. After it sends, that scheduled message is
                done. Gmail does not add a weekly or monthly repeat to it.
              </p>
              <p>
                You can copy the message and schedule it again by hand, but that
                means setting every send separately. A recurring email service
                keeps one message and schedule together.
              </p>
            </section>
            <section className={styles.section} aria-labelledby="set-up-title">
              <h2 id="set-up-title">Set up an email that repeats</h2>
              <ol className={styles.list}>
                <li>Connect the Gmail account the email should come from.</li>
                <li>
                  Add the recipients, subject, and message you want to send.
                </li>
                <li>Choose a repeat pattern, time, and time zone.</li>
                <li>Review the next send date and save the schedule.</li>
              </ol>
              <div className={styles.note}>
                <p>
                  RecurMail sends each message from your Gmail address, so it
                  appears in Sent and replies come back to you. It requests
                  permission to send email and cannot read your inbox, and adds
                  zero branding to your emails.
                </p>
              </div>
            </section>
            <section
              className={styles.section}
              aria-labelledby="patterns-title"
            >
              <h2 id="patterns-title">
                Choose a schedule that fits the message
              </h2>
              <p>
                Use a monthly schedule for rent reminders or invoices, weekdays
                for a regular team update, or every other Friday for a
                timesheet. Set the time zone where the email should arrive.
              </p>
              <p>
                You can review or pause a schedule when plans change. RecurMail
                keeps a send history so you can check when each message went
                out.
              </p>
            </section>

            <section className={styles.ctaCard} aria-labelledby="guide-cta">
              <h2 id="guide-cta">
                Try recurring Gmail emails free in under two minutes
              </h2>
              <p>
                No browser extension, no paid tiers, zero branding in your
                emails, and Google-verified send-only access.
              </p>
              <div className={styles.ctaActions}>
                <a
                  className={styles.ctaPrimary}
                  href="/auth/signin"
                  data-track="cta_click"
                  data-track-location="guide"
                  data-track-label="create_free_account_recurring_email_gmail"
                >
                  Create free account
                </a>
                <a
                  className={styles.ctaSecondary}
                  href="/#how-it-works"
                  data-track="cta_click"
                  data-track-location="guide"
                  data-track-label="how_recurmail_works"
                >
                  Read how RecurMail works
                </a>
              </div>
            </section>

            <section className={styles.section} aria-labelledby="next-title">
              <h2 id="next-title">More Gmail recurring email guides</h2>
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
                Compare with a{" "}
                <a
                  className={styles.textLink}
                  href="/guides/gmail-recurring-email-extension-alternative"
                >
                  Gmail recurring email extension alternative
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
