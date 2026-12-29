import type { Metadata } from "next";
import { SiteFooter } from "../components/SiteFooter";
import { SiteHeader } from "../components/SiteHeader";
import { ALL_GUIDE_SUMMARIES } from "../lib/guides";
import { SITE_URL } from "../lib/site";
import styles from "./page.module.css";

const faqs = [
  {
    question: "Can Gmail send recurring emails on its own?",
    answer:
      "No. Gmail's Schedule send delivers one message at one chosen time. It does not repeat. RecurMail lets you write a message once, choose a schedule, and sends each message from your Gmail account.",
  },
  {
    question: "Is RecurMail free?",
    answer: "Yes. RecurMail is free and has no paid plans.",
  },
  {
    question: "Can RecurMail read my email?",
    answer:
      "No. RecurMail requests permission to send email for you. It cannot read your inbox, sent mail, drafts, or contacts.",
  },
  {
    question: "How many emails can I send each day from Gmail?",
    answer:
      "Personal Gmail accounts can send to about 500 recipients each day. Google Workspace accounts can send to about 2,000. To, Cc, and Bcc recipients count. RecurMail totals your schedules and warns you as you approach the limit.",
  },
  {
    question: "Does RecurMail work with Google Workspace?",
    answer:
      "Yes. RecurMail works with personal Gmail and Google Workspace accounts and uses the daily limit for each account type.",
  },
];

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Send recurring emails from Gmail for free | RecurMail",
  description:
    "Write an email once and choose a schedule. RecurMail sends it from your Gmail account each time, with a record in Sent. Free to use.",
  alternates: { canonical: SITE_URL },
  openGraph: {
    type: "website",
    siteName: "RecurMail",
    title: "Send recurring emails from your own Gmail | RecurMail",
    description:
      "Send rent reminders, weekly updates, and other repeat emails from your Gmail address. RecurMail is free to use.",
    url: SITE_URL,
    images: [
      {
        url: `${SITE_URL}/opengraph-image`,
        width: 1200,
        height: 630,
        alt: "RecurMail sends scheduled emails from your Gmail account",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Send recurring emails from Gmail for free | RecurMail",
    description:
      "Write an email once, choose a schedule, and send it from your Gmail account each time.",
    images: [`${SITE_URL}/opengraph-image`],
  },
};

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: SITE_URL,
      name: "RecurMail",
    },
    {
      "@type": "SoftwareApplication",
      "@id": `${SITE_URL}/#software`,
      name: "RecurMail",
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      description:
        "Send recurring emails from your own Gmail account on a schedule with the RecurMail web app.",
      url: SITE_URL,
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    },
    {
      "@type": "FAQPage",
      "@id": `${SITE_URL}/#faq`,
      mainEntity: faqs.map(({ question, answer }) => ({
        "@type": "Question",
        name: question,
        acceptedAnswer: { "@type": "Answer", text: answer },
      })),
    },
  ],
};

export default function HomePage() {
  return (
    <>
      <a className={`skip-link ${styles.home}`} href="#main">
        Skip to content
      </a>
      <SiteHeader variant="home" />
      <main id="main">
        <div className="wrap">
          <div className="hero">
            <div>
              <span className="eyebrow">Recurring email for Gmail</span>
              <h1>
                Send recurring emails from <em>your own Gmail.</em>
              </h1>
              <div className="p lede">
                Write the email once and pick a schedule. RecurMail sends it
                from your Gmail address each time, so it appears in Sent and
                replies come back to you. It is free to use.
              </div>
              <div className="hero-cta">
                <a
                  className="btn btn-primary"
                  href="/auth/signin"
                  data-track="cta_click"
                  data-track-location="hero"
                  data-track-label="create_free_account"
                >
                  Create free account
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M5 12h14M13 6l6 6-6 6" />
                  </svg>
                </a>
                <a
                  className="btn btn-ghost"
                  href="#how-it-works"
                  data-track="cta_click"
                  data-track-location="hero"
                  data-track-label="see_how_it_works"
                >
                  See how it works
                </a>
              </div>
              <div className="hero-note">
                <span className="pill">Free with no paid plans</span>
                <span className="pill">Never reads your inbox</span>
                <span className="pill">Zero branding in your emails</span>
                <span className="pill">Works in your browser</span>
              </div>
            </div>
            <div
              className="hero-art"
              role="img"
              aria-label="An example of a recurring email in RecurMail"
            >
              <div className="compose float">
                <div className="compose-top">
                  <span>Rent reminder</span>
                  <span className="dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                </div>
                <div className="field">
                  <span>To</span>
                  <span>landlord@example.com</span>
                </div>
                <div className="field">
                  <span>Subject</span>
                  <span>Rent for this month</span>
                </div>
                <div className="compose-body">
                  Hi Sam, just a reminder that this month&apos;s rent is on its
                  way today. Thanks!
                </div>
                <div className="repeat">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M17 2l4 4-4 4" />
                    <path d="M3 11V9a3 3 0 0 1 3-3h15" />
                    <path d="M7 22l-4-4 4-4" />
                    <path d="M21 13v2a3 3 0 0 1-3 3H3" />
                  </svg>
                  <div>
                    <strong>Repeats on the 1st of every month at 9:00</strong>
                    <small>Next · Jan 1 · Feb 1 · Mar 1</small>
                  </div>
                </div>
              </div>
              <div className="sent-toast" aria-hidden="true">
                <b>✓ Sent</b> Rent reminder · 9:00
              </div>
            </div>
          </div>
          <div className="trust-strip">
            <div className="trust-card">
              <strong>Google-verified send-only access</strong>
              <span>
                Approved by Google for <code>gmail.send</code> only. RecurMail
                cannot read your inbox, drafts, or contacts.
              </span>
            </div>
            <div className="trust-card">
              <strong>Open source (GNU AGPL-3.0)</strong>
              <span>
                Inspect how tokens are encrypted and schedules run in the public{" "}
                <a
                  href="https://github.com/hassaans/recurmail"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  GitHub repository
                </a>
                .
              </span>
            </div>
            <div className="trust-card">
              <strong>Zero branding in your emails</strong>
              <span>
                Messages leave straight from your Gmail Sent folder with no
                &ldquo;Sent with&rdquo; footer or watermark.
              </span>
            </div>
          </div>
        </div>

        <section id="how-it-works" className="band" aria-labelledby="how-title">
          <div className="wrap">
            <div className="section-head">
              <span className="eyebrow">How it works</span>
              <h2 id="how-title">How to send a recurring email from Gmail</h2>
              <div className="p">
                Gmail&apos;s Schedule send only sends one message once.
                RecurMail adds a repeat schedule in three steps.
              </div>
            </div>
            <ol className="steps">
              <li>
                <h3>Connect your Gmail</h3>
                <div className="p">
                  Sign in with Google and allow RecurMail to send email for you.
                  That is the only permission it requests.
                </div>
              </li>
              <li>
                <h3>Write the email</h3>
                <div className="p">
                  Add recipients, Cc and Bcc, a subject, and your message. The
                  form works like the one you already know in Gmail.
                </div>
              </li>
              <li>
                <h3>Pick a schedule</h3>
                <div className="p">
                  Choose when it repeats and which time zone to use. RecurMail
                  sends each message on time and keeps a history.
                </div>
              </li>
            </ol>
            <div id="demo" className="demo-box">
              <div className="demo-head">
                <h3>Watch a 1-minute walkthrough</h3>
                <span>Narrated with captions · No sign-up required</span>
              </div>
              <div className="demo-frame">
                <video
                  className="demo-video"
                  controls
                  playsInline
                  preload="metadata"
                  poster="/opengraph-image"
                  aria-label="Narrated walkthrough showing how to connect Gmail and schedule a recurring email in RecurMail"
                >
                  <source src="/demo/recurmail-demo.mp4" type="video/mp4" />
                  <track
                    kind="captions"
                    src="/demo/recurmail-demo.vtt"
                    srcLang="en"
                    label="English captions"
                    default
                  />
                  Your browser does not support embedded video.
                </video>
              </div>
            </div>
          </div>
        </section>

        <section aria-labelledby="schedule-title">
          <div className="wrap">
            <div className="section-head">
              <span className="eyebrow">Any schedule</span>
              <h2 id="schedule-title">Schedule an email for any pattern</h2>
              <div className="p">
                Weekly is easy. RecurMail also handles less common schedules and
                adjusts for daylight saving time.
              </div>
            </div>
            <ul className="cal-grid">
              <li className="cal">
                <div className="cal-head">Monthly</div>
                <div className="cal-body">
                  <div className="cal-when">1st of every month</div>
                  <div className="cal-time">9:00 am</div>
                  <div className="cal-what">Rent reminder to your landlord</div>
                </div>
              </li>
              <li className="cal">
                <div className="cal-head">Weekdays</div>
                <div className="cal-body">
                  <div className="cal-when">Every weekday</div>
                  <div className="cal-time">5:30 pm</div>
                  <div className="cal-what">End-of-day update to your team</div>
                </div>
              </li>
              <li className="cal">
                <div className="cal-head">Every 2 weeks</div>
                <div className="cal-body">
                  <div className="cal-when">Every other Friday</div>
                  <div className="cal-time">4:00 pm</div>
                  <div className="cal-what">Timesheet to your manager</div>
                </div>
              </li>
              <li className="cal">
                <div className="cal-head">Quarterly</div>
                <div className="cal-body">
                  <div className="cal-when">Last day of each quarter</div>
                  <div className="cal-time">10:00 am</div>
                  <div className="cal-what">Invoice to a client</div>
                </div>
              </li>
              <li className="cal">
                <div className="cal-head">Weekly</div>
                <div className="cal-body">
                  <div className="cal-when">Every Sunday</div>
                  <div className="cal-time">11:00 am</div>
                  <div className="cal-what">Check-in with your parents</div>
                </div>
              </li>
              <li className="cal">
                <div className="cal-head">Yearly</div>
                <div className="cal-body">
                  <div className="cal-when">Every March 14</div>
                  <div className="cal-time">8:00 am</div>
                  <div className="cal-what">Birthday note to a friend</div>
                </div>
              </li>
            </ul>
          </div>
        </section>

        <section id="web-app" className="band" aria-labelledby="ways-title">
          <div className="wrap">
            <div className="section-head">
              <span className="eyebrow">In your browser</span>
              <h2 id="ways-title">Manage recurring emails in one place</h2>
              <div className="p">
                Connect Gmail, write the message, choose a schedule, and review
                your sent email from the RecurMail web app.
              </div>
            </div>
            <ul className="ways">
              <li className="way">
                <span className="tag">Web</span>
                <h3>Keep your schedules together</h3>
                <div className="p">
                  Review upcoming sends, update a message, or pause a schedule
                  when your plans change.
                </div>
              </li>
              <li className="way">
                <span className="tag">Send history</span>
                <h3>Check what has gone out</h3>
                <div className="p">
                  RecurMail keeps a history of messages it sends so you can
                  confirm the date and destination.
                </div>
              </li>
            </ul>
          </div>
        </section>

        <section aria-labelledby="limit-title">
          <div className="wrap limit">
            <div className="limit-copy">
              <span className="eyebrow">
                Gmail&apos;s daily recipient limits
              </span>
              <h2 id="limit-title">
                Stay under Gmail&apos;s daily sending limit
              </h2>
              <div className="p">
                Personal Gmail can send to about 500 recipients a day. Google
                Workspace can send to about 2,000. Recipients in To, Cc, and Bcc
                all count.
              </div>
              <div className="p">
                RecurMail totals the recipients in your schedules, finds your
                busiest 24 hours, and warns you as you approach the limit. If
                Gmail turns a send away, RecurMail holds it and retries when
                there is room.
              </div>
            </div>
            <div className="meter-card">
              <h3>Your busiest 24 hours</h3>
              <div
                className="meter"
                role="img"
                aria-label="Daily limit meter showing a schedule above the limit"
              >
                <i />
              </div>
              <div className="meter-legend">
                <span>0</span>
                <span>400</span>
                <span>500</span>
              </div>
              <div className="warn">
                <strong>Heads up.</strong> Your schedules send to 620 people
                between Monday at 8:00 and Tuesday at 8:00. Personal Gmail
                accounts can send to about 500 recipients a day.
              </div>
            </div>
          </div>
        </section>

        <section className="band" aria-labelledby="privacy-title">
          <div className="wrap">
            <div className="section-head">
              <span className="eyebrow">Google permissions</span>
              <h2 id="privacy-title">RecurMail only asks to send email</h2>
              <div className="p">
                RecurMail asks Google for permission to send email on your
                behalf. It does not request access to your mailbox.
              </div>
            </div>
            <div className="privacy">
              <div className="priv">
                <h3>What RecurMail can do</h3>
                <ul>
                  <li>Send the emails you schedule from your address</li>
                  <li>
                    Store the schedules and messages you write in RecurMail
                  </li>
                  <li>Keep a history of what it sent and when</li>
                </ul>
              </div>
              <div className="priv no">
                <h3>What RecurMail cannot do</h3>
                <ul>
                  <li>Read your inbox, sent mail, or drafts</li>
                  <li>See your contacts or labels</li>
                  <li>Change or delete anything in Gmail</li>
                </ul>
              </div>
            </div>
            <div className="p fine">
              Gmail refresh tokens are encrypted at rest. You can disconnect
              RecurMail from your Google account settings, and your schedules
              will pause.
            </div>
          </div>
        </section>

        <section id="faq" aria-labelledby="faq-title">
          <div className="wrap">
            <div className="section-head">
              <span className="eyebrow">FAQ</span>
              <h2 id="faq-title">Questions about recurring emails in Gmail</h2>
            </div>
            <div className="faq">
              {faqs.map(({ question, answer }, index) => (
                <details
                  key={question}
                  open={index === 0}
                  data-track-toggle="faq_opened"
                  data-track-question={index + 1}
                >
                  <summary>{question}</summary>
                  <div className="p">{answer}</div>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section id="guides" className="band" aria-labelledby="guides-title">
          <div className="wrap">
            <div className="section-head">
              <span className="eyebrow">Gmail guides</span>
              <h2 id="guides-title">More on recurring email</h2>
              <div className="p">
                Learn what Gmail can schedule and how recurring email tools
                work.
              </div>
            </div>
            <div className="guide-links">
              <a className="guide-link" href="/guides/recurring-email-gmail">
                <h3>How to send recurring email in Gmail</h3>
                <div className="p">
                  See the options in Gmail and how to repeat a message on a
                  schedule.
                </div>
              </a>
              <a
                className="guide-link"
                href="/guides/gmail-recurring-email-extension-alternative"
              >
                <h3>A recurring email extension alternative</h3>
                <div className="p">
                  Compare browser extensions with a service that sends from your
                  Gmail account.
                </div>
              </a>
              <a
                className="guide-link"
                href="/guides/free-boomerang-alternative-gmail"
              >
                <h3>Free Boomerang alternative for Gmail</h3>
                <div className="p">
                  Send repeating Gmail emails without paying for a monthly
                  extension plan.
                </div>
              </a>
              <a
                className="guide-link"
                href="/guides/recurring-email-gmail-iphone-android"
              >
                <h3>Recurring emails on iPhone &amp; Android</h3>
                <div className="p">
                  Set up repeating Gmail schedules right from Safari or mobile
                  Chrome.
                </div>
              </a>
              <a
                className="guide-link"
                href="/guides/monthly-rent-reminder-email-gmail"
              >
                <h3>Monthly rent reminder email templates</h3>
                <div className="p">
                  Copy-paste landlord and tenant reminders scheduled for the 1st
                  of every month.
                </div>
              </a>
              <a
                className="guide-link"
                href="/guides/monthly-invoice-follow-up-email-gmail"
              >
                <h3>Monthly invoice follow-up templates</h3>
                <div className="p">
                  Polite recurring billing reminders sent straight from your
                  Gmail with zero branding.
                </div>
              </a>
            </div>
            <div className="p fine">
              <a href="/guides">
                Browse all {ALL_GUIDE_SUMMARIES.length} Gmail guides and
                templates &rarr;
              </a>
            </div>
          </div>
        </section>

        <div className="wrap">
          <div className="closing">
            <h2>Set up a message to repeat</h2>
            <div className="p">
              Choose the recipients, write the email, and set its schedule.
            </div>
            <a
              className="btn"
              href="/auth/signin"
              data-track="cta_click"
              data-track-location="final_cta"
              data-track-label="create_free_account"
            >
              Create free account
            </a>
          </div>
        </div>
        <script type="application/ld+json">
          {JSON.stringify(structuredData).replace(/</g, "\\u003c")}
        </script>
      </main>
      <SiteFooter variant="marketing" />
    </>
  );
}
