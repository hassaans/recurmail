import type { Metadata } from "next";
import { SITE_URL } from "./site";

export const GUIDES_LAST_MODIFIED = new Date("2026-12-22");

export type GuideCategory = "Getting started" | "Comparisons" | "Templates";

export type GuideComparison = {
  heading: string;
  intro: string;
  otherName: string;
  rows: Array<{
    feature: string;
    recurmail: string;
    other: string;
  }>;
  footnote?: string;
};

export type GuideTemplate = {
  title: string;
  badge: string;
  schedule: string;
  to: string;
  subject: string;
  body: string;
};

export type GuideStep = {
  /** Steps without a name show as a plain numbered list. */
  name?: string;
  text: string;
};

export type GuideSection = {
  id: string;
  heading: string;
  paragraphs: string[];
  bullets?: string[];
  note?: string;
};

export type GuideFaq = {
  question: string;
  answer: string;
};

export type GuideSummary = {
  slug: string;
  category: GuideCategory;
  shortTitle: string;
  shortDescription: string;
};

export type GuideDefinition = GuideSummary & {
  eyebrow: string;
  metaTitle: string;
  metaDescription: string;
  h1: string;
  lead: string;
  /** Breadcrumb text, when `shortTitle` is too long for it. */
  breadcrumbTitle?: string;
  /** The guide link in the site header. Defaults to the guides hub. */
  headerLink?: "gmail" | "extension";
  quickFacts: string[];
  /** Sections shown before the comparison, templates, and steps. */
  introSections?: GuideSection[];
  comparison?: GuideComparison;
  templates?: GuideTemplate[];
  stepsHeading?: string;
  steps?: GuideStep[];
  stepsNote?: string;
  sections: GuideSection[];
  faqs: GuideFaq[];
  ctaHeading: string;
  ctaBody: string;
  /** Analytics label for the main button. Defaults to one built from the slug. */
  ctaTrackLabel?: string;
  ctaSecondary?: { text: string; trackLabel: string };
  relatedHeading?: string;
  relatedSlugs: string[];
  /** A guide linked in the sentence under the related cards. */
  relatedLink?: { before: string; text: string; slug: string };
};

export const RECURRING_EMAIL_GMAIL_GUIDE: GuideDefinition = {
  slug: "recurring-email-gmail",
  category: "Getting started",
  eyebrow: "Gmail guide",
  shortTitle: "How to send recurring email in Gmail",
  shortDescription:
    "See what Gmail Schedule send can do, where it stops, and how to repeat a message automatically.",
  metaTitle: "How to Send Recurring Email in Gmail | RecurMail",
  metaDescription:
    "Learn what Gmail's Schedule send can do, where it falls short for repeat messages, and how to send recurring email from your Gmail account.",
  h1: "How to send recurring email in Gmail",
  lead: "Gmail can send a message later once. To repeat the same email weekly or monthly, use a recurring email tool that sends through your Gmail account.",
  headerLink: "gmail",
  quickFacts: [],
  introSections: [
    {
      id: "schedule-send",
      heading: "What Gmail Schedule send does",
      paragraphs: [
        "Gmail's Schedule send lets you choose a future date and time for one message. After it sends, that scheduled message is done. Gmail does not add a weekly or monthly repeat to it.",
        "You can copy the message and schedule it again by hand, but that means setting every send separately. A recurring email service keeps one message and schedule together.",
      ],
    },
  ],
  stepsHeading: "Set up an email that repeats",
  steps: [
    { text: "Connect the Gmail account the email should come from." },
    { text: "Add the recipients, subject, and message you want to send." },
    { text: "Choose a repeat pattern, time, and time zone." },
    { text: "Review the next send date and save the schedule." },
  ],
  stepsNote:
    "RecurMail sends each message from your Gmail address, so it appears in Sent and replies come back to you. It requests permission to send email and cannot read your inbox, and adds zero branding to your emails.",
  sections: [
    {
      id: "patterns",
      heading: "Choose a schedule that fits the message",
      paragraphs: [
        "Use a monthly schedule for rent reminders or invoices, weekdays for a regular team update, or every other Friday for a timesheet. Set the time zone where the email should arrive.",
        "You can review or pause a schedule when plans change. RecurMail keeps a send history so you can check when each message went out.",
      ],
    },
  ],
  faqs: [],
  ctaHeading: "Try recurring Gmail emails free in under two minutes",
  ctaBody:
    "No browser extension, no paid tiers, zero branding in your emails, and Google-verified send-only access.",
  ctaTrackLabel: "create_free_account_recurring_email_gmail",
  ctaSecondary: {
    text: "Read how RecurMail works",
    trackLabel: "how_recurmail_works",
  },
  relatedSlugs: [
    "recurring-email-gmail-iphone-android",
    "monthly-rent-reminder-email-gmail",
    "free-boomerang-alternative-gmail",
  ],
  relatedLink: {
    before: "Compare with a",
    text: "Gmail recurring email extension alternative",
    slug: "gmail-recurring-email-extension-alternative",
  },
};

export const EXTENSION_ALTERNATIVE_GUIDE: GuideDefinition = {
  slug: "gmail-recurring-email-extension-alternative",
  category: "Comparisons",
  eyebrow: "Gmail guide",
  shortTitle: "A recurring email extension alternative",
  shortDescription:
    "Compare browser extensions with a web app that sends from your Gmail account even when your devices are off.",
  breadcrumbTitle: "Extension alternative",
  metaTitle: "Free Gmail Recurring Email Extension Alternative | RecurMail",
  metaDescription:
    "Compare a free Gmail recurring email extension alternative with browser add-ons, and learn what to check before connecting an account.",
  h1: "A free alternative to Gmail recurring email extensions",
  lead: "A browser extension can add repeat scheduling to the Gmail screen. A separate service can manage schedules outside the browser and send from your Gmail account—with no 3-email cap and zero branding in your emails.",
  headerLink: "extension",
  quickFacts: [],
  sections: [
    {
      id: "compare",
      heading: "What to compare before choosing",
      paragraphs: [
        "Check where schedules are stored, whether your computer must stay open, which Google permissions the tool requests, whether the free tier caps you at 3 recurring emails or appends a branding tagline, and how it handles time zones and failed sends. Those details affect how a schedule behaves after setup.",
        "An extension works in the browser where you installed it. A service such as RecurMail runs scheduled sends on its servers, so your browser and phone can be off when an email is due.",
      ],
    },
    {
      id: "permissions",
      heading: "Review Gmail permissions",
      paragraphs: [
        "Before connecting any tool, read the Google permissions screen. A service that only sends scheduled email should not need access to read your inbox, drafts, or contacts. You can remove an app's access later from your Google account settings.",
      ],
      note: "RecurMail requests permission to send email on your behalf. It cannot read your inbox, sent mail, drafts, or contacts. Scheduled messages appear in your Sent folder with zero promotional footer.",
    },
    {
      id: "which",
      heading: "Which option fits your workflow?",
      paragraphs: [],
      bullets: [
        "Choose an extension if you want scheduling controls inside Gmail and are comfortable relying on a browser add-on.",
        "Choose a separate service if schedules should keep running when your devices are off, if you want to avoid 3-email caps and promotional footers, or if you want to manage schedules from a phone.",
        "Use Gmail Schedule send for a single message that should go out later once.",
      ],
    },
  ],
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
  ctaHeading: "Skip the extension — schedule recurring Gmail emails free",
  ctaBody:
    "Works in any desktop or phone browser, adds zero branding to your emails, and is open source under GNU AGPL-3.0.",
  ctaTrackLabel: "create_free_account_extension_alternative",
  ctaSecondary: {
    text: "See RecurMail's features and privacy details",
    trackLabel: "features_and_privacy",
  },
  relatedHeading: "Compare specific Gmail tools",
  relatedSlugs: [
    "recurring-emails-for-gmail-alternative",
    "free-boomerang-alternative-gmail",
    "free-right-inbox-alternative-gmail",
  ],
  relatedLink: {
    before: "Read",
    text: "how to send recurring email in Gmail",
    slug: "recurring-email-gmail",
  },
};

/** Guides served by `app/guides/[slug]`. The two above have their own routes. */
export const DYNAMIC_GUIDES: GuideDefinition[] = [
  {
    slug: "free-boomerang-alternative-gmail",
    category: "Comparisons",
    eyebrow: "Comparison",
    shortTitle: "Free Boomerang alternative for Gmail",
    shortDescription:
      "Compare Boomerang's paid recurring email plans with RecurMail's free, no-extension scheduler.",
    metaTitle:
      "Free Boomerang Alternative for Recurring Gmail Emails | RecurMail",
    metaDescription:
      "Need recurring emails in Gmail without paying for Boomerang? Compare Boomerang with RecurMail: free forever, no browser extension, zero email branding, and send-only Google access.",
    h1: "A free Boomerang alternative for recurring emails in Gmail",
    lead: "Boomerang is a well-known Gmail add-on, but recurring messages require a paid subscription (around $15/month) and a browser extension. If you only need emails that repeat on a schedule from your own Gmail, RecurMail does that for free in any browser.",
    quickFacts: [
      "Free with no paid plans",
      "No browser extension needed",
      "Zero branding in your emails",
      "Google-verified send-only access",
    ],
    comparison: {
      heading: "RecurMail vs. Boomerang for recurring Gmail emails",
      intro:
        "Boomerang bundles inbox pause, read receipts, meeting scheduling, and follow-up reminders into a full Gmail suite. RecurMail focuses on one job—repeating emails from your Gmail—and keeps it simple and free.",
      otherName: "Boomerang for Gmail",
      rows: [
        {
          feature: "Recurring emails price",
          recurmail: "Free forever (no paid tiers)",
          other: "Paid plan required (around $15/month)",
        },
        {
          feature: "How it runs",
          recurmail: "Web app — works on desktop, iPhone, and Android",
          other: "Browser extension / Gmail add-on",
        },
        {
          feature: "Google permissions",
          recurmail: "Send email only (gmail.send) — cannot read your inbox",
          other: "Broader mailbox access for inbox features",
        },
        {
          feature: "Branding or watermarks",
          recurmail: "None — plain emails from your Gmail Sent folder",
          other: "Depends on plan and feature settings",
        },
        {
          feature: "Sends when laptop is off",
          recurmail: "Yes — scheduled on RecurMail's servers",
          other: "Yes — once scheduled through the service",
        },
        {
          feature: "Open source",
          recurmail: "Yes (AGPL-3.0 on GitHub)",
          other: "Proprietary",
        },
      ],
      footnote:
        "Boomerang pricing and feature details are based on publicly available information and can change. Check Boomerang's site for its full suite of inbox tools.",
    },
    stepsHeading: "Switch from Boomerang to RecurMail in under two minutes",
    steps: [
      {
        name: "Sign in with Google",
        text: "Open recurmail.com in any desktop or mobile browser and click Create free account.",
      },
      {
        name: "Connect your Gmail (send-only)",
        text: "Allow RecurMail to send email on your behalf. Google's consent screen shows that RecurMail cannot read your inbox, drafts, or contacts.",
      },
      {
        name: "Recreate your repeating email",
        text: "Copy your recipients, subject, and body into New schedule, pick daily, weekly, monthly, or a custom interval, and check the next 5 send times.",
      },
      {
        name: "Send a test and save",
        text: "Click Send me a test to inspect the exact message in your own Gmail, then click Save schedule and pause or cancel the old Boomerang job.",
      },
    ],
    sections: [
      {
        id: "when-boomerang-fits",
        heading: "When Boomerang still makes sense",
        paragraphs: [
          "If your workflow depends on Boomerang's broader inbox toolkit—like Inbox Pause, Respondable writing scores, read receipts, or automatic follow-up nudges when someone does not reply—Boomerang may still be worth its monthly fee.",
          "If you installed Boomerang mainly to send a monthly rent reminder, weekly team check-in, or recurring invoice from Gmail, paying every month for one scheduling feature adds up quickly. RecurMail gives you that repeating schedule with zero paywall and no extra buttons injected into your Gmail inbox.",
        ],
      },
      {
        id: "privacy-difference",
        heading: "Why send-only permissions matter",
        paragraphs: [
          "Tools that pause your inbox or track replies have to request permission to read and modify your mail. Because RecurMail only sends messages you write inside RecurMail, it asks Google for a single scope: permission to send email on your behalf.",
          "Your inbox, sent threads, drafts, and contacts stay untouched. Every scheduled email lands in your normal Gmail Sent folder, and replies come right back to your inbox.",
        ],
        note: "RecurMail is open source under GNU AGPL-3.0 and Google-verified for send-only Gmail access. You can revoke access anytime from your Google Account security settings.",
      },
    ],
    faqs: [
      {
        question: "Is RecurMail really free for recurring Gmail emails?",
        answer:
          "Yes. RecurMail has no paid tiers, no trial countdown, and no cap that locks recurring sends behind a subscription. It sends within Gmail's own daily recipient limits.",
      },
      {
        question: "Will recipients see a 'Sent with RecurMail' footer?",
        answer:
          "No. RecurMail adds zero branding, badges, or promotional links to your emails. Recipients see a normal email from your Gmail address.",
      },
      {
        question: "Does RecurMail work with Google Workspace accounts?",
        answer:
          "Yes. You can connect a personal @gmail.com address or a Google Workspace email, as long as your Workspace admin allows verified third-party apps.",
      },
    ],
    ctaHeading: "Set up your recurring Gmail email without a subscription",
    ctaBody:
      "Connect Gmail with send-only permission, preview your next five send dates, and send a clean test email to yourself first.",
    relatedSlugs: [
      "free-right-inbox-alternative-gmail",
      "recurring-emails-for-gmail-alternative",
      "recurring-email-gmail",
    ],
  },
  {
    slug: "free-right-inbox-alternative-gmail",
    category: "Comparisons",
    eyebrow: "Comparison",
    shortTitle: "Free Right Inbox alternative for Gmail",
    shortDescription:
      "Compare Right Inbox's paid Pro recurring feature with RecurMail's free web scheduler.",
    metaTitle:
      "Free Right Inbox Alternative for Recurring Gmail Emails | RecurMail",
    metaDescription:
      "Looking for a free Right Inbox alternative just to send recurring emails in Gmail? Compare Right Inbox with RecurMail: free forever, no extension, send-only permission, zero branding.",
    h1: "A free Right Inbox alternative for recurring emails in Gmail",
    lead: "Right Inbox adds email tracking, sequences, templates, and CRM sync inside Chrome—and puts recurring emails behind a paid Pro plan. If all you want is reliable recurring emails from your own Gmail without installing a heavy extension, RecurMail is free.",
    quickFacts: [
      "Free forever — no Pro upgrade",
      "Works without a Chrome extension",
      "Zero watermarks or tracking pixels",
      "Cannot read your inbox or contacts",
    ],
    comparison: {
      heading: "RecurMail vs. Right Inbox for recurring Gmail sends",
      intro:
        "Right Inbox is built for sales and outreach workflows inside Chrome. RecurMail is built for everyday people and teams who just want an email to go out from Gmail on a predictable schedule.",
      otherName: "Right Inbox",
      rows: [
        {
          feature: "Recurring emails price",
          recurmail: "Free with no paid plans",
          other: "Requires a paid Pro plan",
        },
        {
          feature: "Extension required",
          recurmail: "No — runs in any desktop or phone browser",
          other: "Yes — Chrome/browser extension inside Gmail",
        },
        {
          feature: "Google account permissions",
          recurmail: "Send email only (gmail.send)",
          other: "Broader permissions for tracking, templates, and inbox tools",
        },
        {
          feature: "Outgoing email branding",
          recurmail: "Zero branding or tracking pixels",
          other: "Sales tracking features available on plans",
        },
        {
          feature: "Daylight saving & time zones",
          recurmail: "Automatic per-schedule time zone + next 5 send preview",
          other: "Managed inside Gmail compose",
        },
        {
          feature: "Source code",
          recurmail: "Open source (AGPL-3.0)",
          other: "Proprietary",
        },
      ],
      footnote:
        "Right Inbox plans and features can change over time. Refer to Right Inbox directly if you need CRM sync, open tracking, or multi-step sales sequences.",
    },
    stepsHeading: "Schedule a repeating Gmail email without Right Inbox",
    steps: [
      {
        name: "Create your free RecurMail account",
        text: "Visit recurmail.com from Chrome, Safari, Firefox, or your phone and sign in with Google.",
      },
      {
        name: "Grant send-only Gmail permission",
        text: "Click Connect Gmail. RecurMail only asks to send the emails you schedule—never to read your inbox.",
      },
      {
        name: "Write your email and pick a schedule",
        text: "Add To, Cc, or Bcc, write your message, choose daily, weekly, monthly, or custom repeats, and pick your time zone.",
      },
      {
        name: "Test and save",
        text: "Use Send me a test to verify formatting in your own Gmail, then click Save schedule. Pause or edit anytime.",
      },
    ],
    sections: [
      {
        id: "lighter-than-sales-extension",
        heading: "Keep Gmail clean without another browser extension",
        paragraphs: [
          "Browser extensions that modify Gmail's compose window can slow down your tab, break when Gmail updates its layout, and only work on the computer where you installed them.",
          "RecurMail stays completely separate from your Gmail interface. You manage your schedules in a fast web app—on desktop, iPhone, or Android—and every message still goes out natively through your Gmail account.",
        ],
      },
      {
        id: "honest-fit",
        heading: "When to pick Right Inbox vs. RecurMail",
        paragraphs: [
          "Choose Right Inbox if you are running sales outreach and need open/click tracking, CRM integrations, or conditional follow-up sequences inside Chrome.",
          "Choose RecurMail if you want a straightforward, private, zero-cost way to send recurring reminders, status updates, or monthly invoices from your own Gmail address.",
        ],
        note: "Every email RecurMail sends appears in your Gmail Sent folder with zero promotional footer and no hidden tracking pixels.",
      },
    ],
    faqs: [
      {
        question: "Do I have to uninstall Right Inbox to try RecurMail?",
        answer:
          "No. RecurMail does not touch your browser or Gmail's interface, so you can test it side-by-side and only remove extensions once your schedules are moved over.",
      },
      {
        question: "Can I pause a recurring email for one week or month?",
        answer:
          "Yes. From your RecurMail dashboard, click Pause on any schedule and Resume whenever you want it to start sending again.",
      },
      {
        question: "How many Gmail accounts can I connect?",
        answer:
          "You can connect multiple Gmail or Google Workspace accounts in RecurMail and pick which address each schedule sends from.",
      },
    ],
    ctaHeading: "Send recurring Gmail emails without a Pro extension",
    ctaBody:
      "Start free in your browser—no Chrome extension, no inbox read access, and zero branding in your emails.",
    relatedSlugs: [
      "free-boomerang-alternative-gmail",
      "recurring-emails-for-gmail-alternative",
      "gmail-recurring-email-extension-alternative",
    ],
  },
  {
    slug: "recurring-emails-for-gmail-alternative",
    category: "Comparisons",
    eyebrow: "Comparison",
    shortTitle: "Alternative to Recurring Emails for Gmail",
    shortDescription:
      "No 3-email free cap, no branding tagline in outgoing emails, and no extension to install.",
    metaTitle:
      "Free Alternative to Recurring Emails for Gmail (No Cap, No Branding) | RecurMail",
    metaDescription:
      "Hit the 3-email cap or branding tagline on Recurring Emails for Gmail? RecurMail is a free, open-source web alternative with no 3-email paywall, zero branding in sent emails, and send-only access.",
    h1: "A free alternative to Recurring Emails for Gmail — no 3-email cap, no branding",
    lead: "If you tried the Recurring Emails for Gmail extension and ran into its 3-email free limit, 10-recipient cap, or promotional tagline stamped onto your outgoing emails, RecurMail removes all three—and works in any browser without installing an extension.",
    quickFacts: [
      "No 3-email free cap",
      "Zero promotional tagline in emails",
      "No Chrome or Firefox extension",
      "Works on iPhone, Android & desktop",
    ],
    comparison: {
      heading: "RecurMail vs. Recurring Emails for Gmail",
      intro:
        "Both tools use Google's send-only permission to send from your Gmail account, so neither reads your inbox. The differences show up in limits, email branding, and where you can manage schedules.",
      otherName: "Recurring Emails for Gmail",
      rows: [
        {
          feature: "Active schedules on free tier",
          recurmail: "No artificial 3-email cap (free forever)",
          other: "Free tier capped at 3 active recurring emails",
        },
        {
          feature: "Recipients per email",
          recurmail:
            "Up to Gmail's own daily recipient limits (with limit warning)",
          other: "Free tier capped at 10 recipients",
        },
        {
          feature: "Branding in sent emails",
          recurmail: "Zero branding — no tagline or watermark added",
          other: "Free tier appends a branding tagline to emails",
        },
        {
          feature: "How you create & edit schedules",
          recurmail: "Clean web app on desktop, iPhone, and Android",
          other: "Extension-first (Chrome/Firefox/Edge + Workspace add-on)",
        },
        {
          feature: "Google permissions",
          recurmail: "Google-verified send-only (gmail.send)",
          other: "Send email on your behalf",
        },
        {
          feature: "Open source",
          recurmail: "Yes (public AGPL-3.0 repo on GitHub)",
          other: "Closed source",
        },
      ],
      footnote:
        "Comparison reflects publicly documented free-tier limits for Recurring Emails for Gmail (recurring-emails-for-gmail.com). Limits may change.",
    },
    stepsHeading: "Move your schedules to RecurMail in four quick steps",
    steps: [
      {
        name: "Sign in at recurmail.com",
        text: "No Chrome Web Store install needed—open recurmail.com in any browser and click Create free account.",
      },
      {
        name: "Connect Gmail with send-only access",
        text: "Grant RecurMail permission to send email on your behalf. Your inbox, drafts, and contacts stay private.",
      },
      {
        name: "Create your recurring schedules",
        text: "Write your message, set To/Cc/Bcc, and choose daily, weekly, monthly, or custom timing with a live 5-date preview.",
      },
      {
        name: "Verify zero branding with a test send",
        text: "Click Send me a test and open it in Gmail to confirm there is no promotional footer—then save.",
      },
    ],
    sections: [
      {
        id: "why-zero-branding-matters",
        heading: "Why watermark-free emails matter",
        paragraphs: [
          "When you send a rent reminder, client invoice follow-up, or weekly update to your manager, a 'Sent with...' promo link at the bottom immediately makes the message look automated or unprofessional.",
          "RecurMail never adds a tagline, banner, or signature to your outgoing emails. What you type in the message box is the exact email your recipient receives from your Gmail address.",
        ],
      },
      {
        id: "gmail-limit-safety",
        heading: "Built-in awareness of Gmail's daily sending limits",
        paragraphs: [
          "Personal Gmail accounts can send to roughly 500 recipients per 24 hours, and Google Workspace accounts can send to roughly 2,000. RecurMail totals recipients across your schedules and warns you ahead of time if a busy day gets close to your limit.",
          "You also get a clean send history for every schedule so you can confirm at a glance that each message went out on time.",
        ],
        note: "Want to inspect how it works before connecting? Watch our 1-minute narrated walkthrough on the homepage or read the full AGPL-3.0 code on GitHub.",
      },
    ],
    faqs: [
      {
        question:
          "Why doesn't RecurMail add a branding tagline to free emails?",
        answer:
          "Because RecurMail has no paid tier to upsell you into. Outgoing emails belong to you—they should look like normal Gmail messages.",
      },
      {
        question: "Will my schedules still send if I close my browser?",
        answer:
          "Yes. Schedules run on RecurMail's servers, so your computer and phone can be completely turned off when an email is due.",
      },
      {
        question: "Can I manage schedules from my phone?",
        answer:
          "Yes. RecurMail works directly in Safari on iPhone and Chrome on Android—no browser extension required.",
      },
    ],
    ctaHeading: "Drop the 3-email cap and promotional taglines",
    ctaBody:
      "Create a free RecurMail account and send clean, watermark-free recurring emails from your own Gmail.",
    relatedSlugs: [
      "gmail-recurring-email-extension-alternative",
      "free-boomerang-alternative-gmail",
      "recurring-email-gmail-iphone-android",
    ],
  },
  {
    slug: "recurring-email-gmail-iphone-android",
    category: "Getting started",
    eyebrow: "Mobile guide",
    shortTitle: "Recurring emails in Gmail on iPhone & Android",
    shortDescription:
      "Send repeating Gmail emails from your phone browser with no Chrome extension needed.",
    metaTitle:
      "How to Send Recurring Emails in Gmail on iPhone & Android (Free) | RecurMail",
    metaDescription:
      "Gmail's iPhone and Android apps can only schedule an email once, and Chrome extensions don't work on phones. Learn how to set up free recurring Gmail emails from Safari or Chrome mobile.",
    h1: "How to send recurring emails in Gmail on iPhone and Android",
    lead: "The Gmail app on iPhone and Android only lets you schedule an email once—and desktop Chrome extensions do not work on mobile. Because RecurMail runs in your phone's browser and sends from our servers, you can create, pause, or edit repeating Gmail schedules right from Safari or Chrome.",
    quickFacts: [
      "Works in Safari & mobile Chrome",
      "No app or extension install",
      "Sends even when your phone is off",
      "Appears in your Gmail Sent folder",
    ],
    stepsHeading: "Set up a recurring Gmail email from your phone",
    steps: [
      {
        name: "Open recurmail.com on your phone",
        text: "Open Safari on iPhone or Chrome on Android, go to recurmail.com, and tap Sign up free to sign in with Google.",
      },
      {
        name: "Connect your Gmail account",
        text: "Tap Connect Gmail and approve Google's verified send-only permission screen. RecurMail cannot read your inbox, drafts, or contacts.",
      },
      {
        name: "Write your email and choose the repeat schedule",
        text: "Tap New schedule, enter recipients, subject, and message, then pick Daily, Weekly, Monthly, or Custom in your local time zone.",
      },
      {
        name: "Preview the next 5 send times and save",
        text: "Check the live date preview, tap Send me a test if you want to verify how it looks in the Gmail app, then tap Save schedule.",
      },
    ],
    templates: [
      {
        title: "Quick mobile reminder to yourself or a partner",
        badge: "Monthly · 1st at 9:00 AM",
        schedule: "Every month on day 1 at 9:00 AM",
        to: "partner@example.com",
        subject: "Monthly bills & utilities check-in",
        body: "Quick monthly reminder to check electric, internet, and rent transfers for this month.\n\nReply here once everything looks set.",
      },
    ],
    sections: [
      {
        id: "why-gmail-app-cant",
        heading: "Why the Gmail mobile app can't repeat scheduled emails",
        paragraphs: [
          "In the Gmail app on iPhone or Android, tapping the three dots and choosing Schedule send only lets you pick a single future date and time. Once that message sends, the schedule is finished.",
          "Most third-party Gmail schedulers rely on desktop Chrome extensions, which mobile Safari and the Gmail app cannot run. A web app like RecurMail avoids extensions completely—you open it in your phone browser, set the repeat once, and every future send runs automatically from the cloud.",
        ],
      },
      {
        id: "works-when-phone-is-off",
        heading: "Keeps sending when your phone is off or offline",
        paragraphs: [
          "Your phone does not need to stay awake, unlocked, or connected to Wi-Fi. RecurMail sends each scheduled email directly through Gmail's servers at the exact time you chose, automatically adjusting for daylight saving time.",
          "Every sent email shows up in your Gmail app's Sent folder immediately, and any replies land in your normal inbox.",
        ],
        note: "Tip: On iPhone Safari, tap Share -> Add to Home Screen if you want one-tap access to your RecurMail schedules alongside Gmail.",
      },
    ],
    faqs: [
      {
        question:
          "Do I need to install anything from the App Store or Play Store?",
        answer:
          "No. RecurMail is a mobile-friendly web app that works right inside Safari on iPhone or Chrome on Android, with nothing to download.",
      },
      {
        question:
          "Can I edit or pause a schedule from my phone while traveling?",
        answer:
          "Yes. Sign in at recurmail.com from any phone or computer to pause, resume, edit the message, or check send history.",
      },
      {
        question: "Will the emails appear in my Gmail app's Sent folder?",
        answer:
          "Yes. RecurMail sends through your connected Gmail account, so every sent message appears in Sent on your phone and desktop.",
      },
    ],
    ctaHeading: "Schedule your first recurring email from your phone",
    ctaBody:
      "Works in Safari and mobile Chrome—free forever, zero branding, and Google-verified send-only access.",
    relatedSlugs: [
      "recurring-email-gmail",
      "monthly-rent-reminder-email-gmail",
      "weekly-status-update-email-gmail",
    ],
  },
  {
    slug: "monthly-rent-reminder-email-gmail",
    category: "Templates",
    eyebrow: "Template & guide",
    shortTitle: "Monthly rent reminder email in Gmail",
    shortDescription:
      "Copy-paste rent reminder templates for landlords and tenants plus automatic 1st-of-month setup.",
    metaTitle:
      "Monthly Rent Reminder Email in Gmail (Free Templates + Auto-Send) | RecurMail",
    metaDescription:
      "Copy a polite monthly rent reminder email template and set it to send automatically from your own Gmail on the 1st of every month for free—with zero branding.",
    h1: "How to send a monthly rent reminder email in Gmail",
    lead: "Whether you are a landlord sending a friendly reminder before the 1st or a tenant sending a quick confirmation to your landlord, writing the same email every month is easy to forget. Copy one of the templates below and schedule it to repeat from your own Gmail for free.",
    quickFacts: [
      "Copy-paste templates included",
      "Repeats monthly on any date",
      "Zero 'Sent with' watermark",
      "Pause anytime when a lease ends",
    ],
    templates: [
      {
        title: "Friendly landlord rent reminder (sent 3 days before the 1st)",
        badge: "Monthly · 28th at 9:00 AM",
        schedule: "Every month on day 28 at 9:00 AM",
        to: "tenant@example.com",
        subject: "Friendly reminder: upcoming rent due on the 1st",
        body: "Hi [Name],\n\nJust a quick reminder that next month's rent is due on the 1st.\n\nYou can send it via our usual method ([Zelle / bank transfer / portal]). If you have already sent it, please ignore this note—and let me know if anything around the unit needs attention.\n\nThanks,\n[Your Name]",
      },
      {
        title: "Tenant rent-sent note to your landlord (sent on the 1st)",
        badge: "Monthly · 1st at 9:00 AM",
        schedule: "Every month on day 1 at 9:00 AM",
        to: "landlord@example.com",
        subject: "Rent for this month",
        body: "Hi [Landlord Name],\n\nJust a quick note that this month's rent has been sent via [transfer method]. Please let me know if you need anything else on my end.\n\nThanks,\n[Your Name]",
      },
    ],
    stepsHeading: "Automate your monthly rent email in Gmail",
    steps: [
      {
        name: "Copy a template and open RecurMail",
        text: "Click Copy email above, then sign in free at recurmail.com with the Gmail account you normally use with your tenant or landlord.",
      },
      {
        name: "Paste the recipient, subject, and message",
        text: "Open New schedule, add the recipient's email address, and paste your customized message.",
      },
      {
        name: "Choose Monthly and pick the day & time",
        text: "Select Monthly, pick day 1 (or day 28 for an early heads-up), choose 9:00 AM in your local time zone, and verify the Next 5 send times.",
      },
      {
        name: "Send a test email to yourself, then save",
        text: "Click Send me a test to double-check names and payment instructions in Gmail. When it looks right, click Save schedule.",
      },
    ],
    sections: [
      {
        id: "tips-for-rent-reminders",
        heading: "Small details that keep rent reminders polite and effective",
        paragraphs: [
          "Keep the tone warm and include a short 'if you already paid, please ignore this note' line so early payers never feel nagged.",
          "Avoid mentioning a specific month name like 'March' inside the subject or body if you want the schedule to run all year without edits. Simple subjects like 'Rent for this month' or 'Friendly reminder: rent due on the 1st' stay accurate every single month.",
        ],
        bullets: [
          "Use the 28th if you want an early heads-up that never skips February.",
          "Add a spouse, co-tenant, or property manager in Cc so everyone sees the same thread.",
          "Set an end date (or click Pause) when the lease term wraps up.",
        ],
        note: "Because RecurMail sends directly from your own Gmail with zero promotional footer, your tenant or landlord sees a normal email from you—and their reply lands straight in your inbox.",
      },
    ],
    faqs: [
      {
        question: "What happens if I schedule a rent reminder for the 31st?",
        answer:
          "For months with fewer days (like February or April), picking the 28th or the 1st avoids any surprise shifts. RecurMail's Next 5 send times preview shows the exact calendar dates before you save.",
      },
      {
        question:
          "Can I stop the reminder automatically when a 12-month lease ends?",
        answer:
          "Yes. In RecurMail's schedule editor you can choose an end date or stop after a set number of sends (for example, 12 sends), or pause and delete the schedule anytime.",
      },
      {
        question: "Will it keep sending if my computer is closed on the 1st?",
        answer:
          "Yes. RecurMail sends on schedule from its servers even when your laptop and phone are turned off.",
      },
    ],
    ctaHeading: "Put your monthly rent reminder on autopilot",
    ctaBody:
      "Send from your own Gmail on the exact day and time each month—free forever, with zero branding.",
    relatedSlugs: [
      "monthly-invoice-follow-up-email-gmail",
      "recurring-email-gmail",
      "recurring-email-gmail-iphone-android",
    ],
  },
  {
    slug: "monthly-invoice-follow-up-email-gmail",
    category: "Templates",
    eyebrow: "Template & guide",
    shortTitle: "Monthly invoice & payment follow-up email",
    shortDescription:
      "Copy-paste client retainer notice and polite payment reminder templates sent cleanly from Gmail.",
    metaTitle:
      "Monthly Invoice & Payment Follow-Up Email in Gmail (Free Templates) | RecurMail",
    metaDescription:
      "Copy polite monthly invoice and payment follow-up email templates and automate them from your own Gmail or Google Workspace account for free—zero watermarks, replies straight to your inbox.",
    h1: "Monthly invoice and payment follow-up email in Gmail",
    lead: "Chasing recurring retainer payments or reminding clients when monthly invoices go out takes mental energy you don't need to spend. Use these clean templates to schedule monthly billing reminders straight from your own Gmail or Google Workspace address—with zero third-party branding.",
    quickFacts: [
      "Sends from your own Gmail / Workspace",
      "Zero 'Sent with' watermark",
      "One-click Pause once paid",
      "Full send history for records",
    ],
    templates: [
      {
        title: "Monthly retainer invoice heads-up (sent on the 1st)",
        badge: "Monthly · 1st at 9:00 AM",
        schedule: "Every month on day 1 at 9:00 AM",
        to: "billing@clientcompany.com",
        subject: "Monthly retainer invoice — [Your Name / Studio]",
        body: "Hi [Client Name],\n\nHope your month is off to a great start. This is a quick note that our regular monthly retainer ($[Amount]) for this month is now due under our standard terms ([Net 15 / Net 30]).\n\nPayment details remain the same ([ACH / wire / Stripe link]). Let me know if your accounts payable team needs anything updated on their end.\n\nBest,\n[Your Name]",
      },
      {
        title: "Polite mid-month payment check-in (sent on the 15th)",
        badge: "Monthly · 15th at 10:00 AM",
        schedule: "Every month on day 15 at 10:00 AM",
        to: "accounts@clientcompany.com",
        subject: "Quick check-in on this month's invoice",
        body: "Hi [Name],\n\nJust following up to make sure this month's invoice made it into the payment queue okay. If it has already been scheduled or sent, feel free to disregard this note.\n\nHappy to resend any details if helpful—thanks as always!\n\nBest,\n[Your Name]",
      },
    ],
    stepsHeading: "Set up recurring billing reminders in Gmail",
    steps: [
      {
        name: "Connect your work Gmail or Google Workspace",
        text: "Sign in free at recurmail.com and connect the Gmail address your clients already recognize. RecurMail asks only to send email.",
      },
      {
        name: "Customize one of the templates above",
        text: "Click New schedule, add the client's billing contact in To (and your main contact in Cc if helpful), and paste your message.",
      },
      {
        name: "Pick Monthly timing in your client's time zone",
        text: "Select Monthly, pick the day and morning send time in your client's time zone, and inspect the Next 5 send times preview.",
      },
      {
        name: "Test the formatting and save",
        text: "Click Send me a test so you can review the exact message in Gmail before a client ever sees it, then click Save schedule.",
      },
    ],
    sections: [
      {
        id: "look-like-a-real-email",
        heading:
          "Why sending from your own Gmail beats automated billing blasts",
        paragraphs: [
          "Automated reminders from third-party billing portals often land in Promotions or get ignored because they come from a no-reply address. A plain, polite note sent directly from your own Gmail address lands in the Primary inbox and gets answered faster.",
          "Because RecurMail adds zero branding footers, your email looks completely personal. Every send is logged in your Gmail Sent folder and in RecurMail's history tab so you always have a clean paper trail.",
        ],
        bullets: [
          "Keep evergreen phrasing ('this month's invoice') so you do not have to edit the month name every 30 days.",
          "Click Pause on a follow-up schedule in one second as soon as a client pays early or finishes a retainer.",
          "Connect separate personal and business Gmail accounts in one RecurMail dashboard if you bill from a Workspace address.",
        ],
        note: "Note: RecurMail schedules clean text and formatted emails (with links to your payment portal or invoice link); it does not attach PDF files automatically.",
      },
    ],
    faqs: [
      {
        question: "Can I include a link to my Stripe, Wise, or invoice portal?",
        answer:
          "Yes. RecurMail's editor supports clean clickable links, bold, italics, and lists so you can link straight to your recurring payment page.",
      },
      {
        question: "Will my clients see any RecurMail branding?",
        answer:
          "Never. Outgoing messages have zero 'Sent with RecurMail' footer, badge, or tracking pixel.",
      },
      {
        question: "Can I pause a follow-up right after a client pays?",
        answer:
          "Yes. Open your RecurMail dashboard from your laptop or phone and click Pause on that schedule in one tap.",
      },
    ],
    ctaHeading: "Stop manually chasing monthly invoice dates",
    ctaBody:
      "Schedule clean, watermark-free payment reminders straight from your own Gmail or Google Workspace account.",
    relatedSlugs: [
      "monthly-rent-reminder-email-gmail",
      "weekly-status-update-email-gmail",
      "free-boomerang-alternative-gmail",
    ],
  },
  {
    slug: "weekly-status-update-email-gmail",
    category: "Templates",
    eyebrow: "Template & guide",
    shortTitle: "Weekly status update email in Gmail",
    shortDescription:
      "Copy-paste Friday update and Monday team check-in templates with automatic weekly scheduling.",
    metaTitle:
      "Weekly Status Update & Team Check-In Email in Gmail (Templates) | RecurMail",
    metaDescription:
      "Copy crisp weekly status update and team check-in email templates and schedule them to send automatically from Gmail every week—free, no extension, adjusts for daylight saving time.",
    h1: "Weekly status update and team check-in email in Gmail",
    lead: "Whether you remind your team every Monday morning to share priorities or prompt everyone for a Friday wrap-up, setting a repeating Gmail email takes two minutes and keeps the habit running every week without you remembering to hit Send.",
    quickFacts: [
      "Weekly, weekdays, or every 2 weeks",
      "Adjusts for daylight saving time",
      "Replies land in your normal Gmail thread",
      "Pause in one click for holidays",
    ],
    templates: [
      {
        title: "Friday team status check-in prompt (sent Fridays at 2:00 PM)",
        badge: "Weekly · Fridays at 2:00 PM",
        schedule: "Every Friday at 2:00 PM",
        to: "team@example.com",
        subject: "Quick Friday check-in: wins & next week",
        body: "Hi everyone,\n\nHappy Friday! Reply-all with a quick 3-bullet update before you log off:\n\n• Shipped this week:\n• Top priority for next week:\n• Anything blocked or needing review:\n\nHave a great weekend!\n[Your Name]",
      },
      {
        title: "Monday morning priorities nudge (sent Mondays at 8:30 AM)",
        badge: "Weekly · Mondays at 8:30 AM",
        schedule: "Every Monday at 8:30 AM",
        to: "team@example.com",
        subject: "Monday priorities check-in",
        body: "Morning team,\n\nQuick weekly kickoff—drop your top 1–2 focus items for this week in a reply so everyone knows who is tackling what.\n\nLet me know if anything needs unblocking today.\n\nBest,\n[Your Name]",
      },
    ],
    stepsHeading: "Schedule your weekly update email in Gmail",
    steps: [
      {
        name: "Sign in free and connect Gmail",
        text: "Go to recurmail.com, sign in with Google, and connect your work Gmail or Google Workspace account with send-only access.",
      },
      {
        name: "Paste your team recipients and template",
        text: "Click New schedule, add your team emails in To (or a Google Group address), and paste one of the templates above.",
      },
      {
        name: "Choose Weekly (or Every 2 weeks) and your time zone",
        text: "Select Weekly, pick Friday or Monday, set your send time and time zone, and review the Next 5 send times preview.",
      },
      {
        name: "Send a test and save",
        text: "Click Send me a test to check how the bullet points render in Gmail, then click Save schedule.",
      },
    ],
    sections: [
      {
        id: "dst-and-vacations",
        heading: "Handles daylight saving time and vacations cleanly",
        paragraphs: [
          "If your team runs on Eastern Time or Pacific Time, a naive UTC timer drifts by an hour twice a year. RecurMail stores your chosen time zone with the schedule so a 2:00 PM Friday prompt always goes out at 2:00 PM local time.",
          "Taking a week off or hitting a company holiday? Open RecurMail on your phone or laptop and click Pause—then click Resume when you are back.",
        ],
        bullets: [
          "Need biweekly sprint or timesheet reminders? Pick Custom -> every 2 weeks on Friday.",
          "Need a daily standup prompt without weekends? Pick Weekly and click the Weekdays shortcut (Mon–Fri).",
          "Edit the message body anytime if your team adds a new recurring question.",
        ],
        note: "Every email comes from your own Gmail address with zero branding, so teammates can hit Reply or Reply All directly in Gmail.",
      },
    ],
    faqs: [
      {
        question:
          "Can I send a recurring email to a Google Group or team alias?",
        answer:
          "Yes. Put your Google Group email (for example, engineering@yourcompany.com) in the To field just like you would in Gmail.",
      },
      {
        question: "Can I schedule an email every other Friday for timesheets?",
        answer:
          "Yes. Choose Custom under Repeat, set it to every 2 weeks on Friday, and confirm the dates in the Next 5 send times preview.",
      },
      {
        question: "What happens if I want to skip a single holiday week?",
        answer:
          "Click Pause on the schedule before that send date and Resume after the holiday passes. Nothing sends while a schedule is paused.",
      },
    ],
    ctaHeading: "Automate your weekly team check-in in two minutes",
    ctaBody:
      "Set the repeat once in your team's time zone and let RecurMail send cleanly from your own Gmail every week.",
    relatedSlugs: [
      "recurring-email-gmail",
      "monthly-invoice-follow-up-email-gmail",
      "recurring-email-gmail-iphone-android",
    ],
  },
];

export const ALL_GUIDES: GuideDefinition[] = [
  RECURRING_EMAIL_GMAIL_GUIDE,
  EXTENSION_ALTERNATIVE_GUIDE,
  ...DYNAMIC_GUIDES,
];

export const ALL_GUIDE_SUMMARIES: GuideSummary[] = ALL_GUIDES.map(
  ({ slug, category, shortTitle, shortDescription }) => ({
    slug,
    category,
    shortTitle,
    shortDescription,
  }),
);

export function getDynamicGuide(slug: string): GuideDefinition | undefined {
  return DYNAMIC_GUIDES.find((guide) => guide.slug === slug);
}

export function getGuideSummariesBySlugs(slugs: string[]): GuideSummary[] {
  return slugs
    .map((slug) => ALL_GUIDE_SUMMARIES.find((item) => item.slug === slug))
    .filter((item): item is GuideSummary => Boolean(item));
}

export function buildGuideMetadata(guide: {
  slug: string;
  metaTitle: string;
  metaDescription: string;
}): Metadata {
  const pageUrl = `${SITE_URL}/guides/${guide.slug}`;
  return {
    metadataBase: new URL(SITE_URL),
    title: guide.metaTitle,
    description: guide.metaDescription,
    alternates: { canonical: pageUrl },
    openGraph: {
      type: "article",
      siteName: "RecurMail",
      title: guide.metaTitle,
      description: guide.metaDescription,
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
      title: guide.metaTitle,
      description: guide.metaDescription,
      images: [`${SITE_URL}/opengraph-image`],
    },
  };
}

export function buildGuideStructuredData(guide: {
  slug: string;
  h1: string;
  metaDescription: string;
  stepsHeading?: string;
  steps?: GuideStep[];
  faqs?: GuideFaq[];
}) {
  const pageUrl = `${SITE_URL}/guides/${guide.slug}`;
  const graph: Record<string, unknown>[] = [
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        {
          "@type": "ListItem",
          position: 1,
          name: "RecurMail",
          item: SITE_URL,
        },
        {
          "@type": "ListItem",
          position: 2,
          name: "Guides",
          item: `${SITE_URL}/guides`,
        },
        {
          "@type": "ListItem",
          position: 3,
          name: guide.h1,
          item: pageUrl,
        },
      ],
    },
    {
      "@type": "Article",
      headline: guide.h1,
      description: guide.metaDescription,
      url: pageUrl,
      dateModified: GUIDES_LAST_MODIFIED.toISOString().slice(0, 10),
      author: {
        "@type": "Organization",
        name: "RecurMail",
        url: SITE_URL,
      },
      publisher: {
        "@type": "Organization",
        name: "RecurMail",
        url: SITE_URL,
      },
      image: `${SITE_URL}/opengraph-image`,
      mainEntityOfPage: pageUrl,
    },
  ];

  if (guide.steps?.length) {
    graph.push({
      "@type": "HowTo",
      name: guide.stepsHeading ?? guide.h1,
      description: guide.metaDescription,
      step: guide.steps.map((step, index) => ({
        "@type": "HowToStep",
        position: index + 1,
        ...(step.name ? { name: step.name } : {}),
        text: step.text,
      })),
    });
  }

  if (guide.faqs?.length) {
    graph.push({
      "@type": "FAQPage",
      mainEntity: guide.faqs.map(({ question, answer }) => ({
        "@type": "Question",
        name: question,
        acceptedAnswer: {
          "@type": "Answer",
          text: answer,
        },
      })),
    });
  }

  return {
    "@context": "https://schema.org",
    "@graph": graph,
  };
}
