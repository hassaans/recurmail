import {
  buildGuideStructuredData,
  type GuideDefinition,
  type GuideSection,
  type GuideStep,
  getGuideSummariesBySlugs,
} from "../lib/guides";
import { CopyTemplateButton } from "./CopyTemplateButton";
import styles from "./GuidePage.module.css";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";

export const guideBaseStyles = `
* { box-sizing: border-box; }
body { margin: 0; background: var(--rm-bg); color: var(--rm-ink); font: 17px/1.6 var(--rm-font-body); -webkit-font-smoothing: antialiased; }
a { color: inherit; }
:focus-visible { outline: 3px solid var(--rm-grape); outline-offset: 3px; border-radius: 6px; }
.wrap { width: min(100% - 56px, 1120px); margin-inline: auto; }
footer { padding: 32px 0 48px; border-top: 1px solid var(--rm-line); color: var(--rm-muted); font-size: 14px; }
.footer-content { display: flex; justify-content: space-between; gap: 24px; flex-wrap: wrap; }
footer p { margin: 0; color: var(--rm-muted); }
@media (max-width: 620px) { .wrap { width: min(100% - 40px, 1120px); } }
`;

type GuidePageProps = {
  guide: GuideDefinition;
};

function GuideSections({ sections }: { sections: GuideSection[] }) {
  return sections.map((section) => (
    <section
      key={section.id}
      className={styles.section}
      aria-labelledby={`${section.id}-title`}
    >
      <h2 id={`${section.id}-title`}>{section.heading}</h2>
      {section.paragraphs.map((text) => (
        <p key={text}>{text}</p>
      ))}
      {section.bullets?.length ? (
        <ul className={styles.list}>
          {section.bullets.map((bullet) => (
            <li key={bullet}>{bullet}</li>
          ))}
        </ul>
      ) : null}
      {section.note ? <GuideNote text={section.note} /> : null}
    </section>
  ));
}

function GuideNote({ text }: { text: string }) {
  return (
    <div className={styles.note}>
      <p>{text}</p>
    </div>
  );
}

function GuideSteps({ steps }: { steps: GuideStep[] }) {
  if (!steps.some((step) => step.name))
    return (
      <ol className={styles.list}>
        {steps.map((step) => (
          <li key={step.text}>{step.text}</li>
        ))}
      </ol>
    );
  return (
    <ol className={styles.stepList}>
      {steps.map((step) => (
        <li key={step.text} className={styles.stepItem}>
          <div>
            {step.name ? <strong>{step.name}</strong> : null}
            <span>{step.text}</span>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function GuidePage({ guide }: GuidePageProps) {
  const related = getGuideSummariesBySlugs(guide.relatedSlugs);
  const structuredData = buildGuideStructuredData(guide);

  return (
    <>
      <style>{guideBaseStyles}</style>
      <a className={styles.skipLink} href="#main">
        Skip to content
      </a>
      <SiteHeader variant="guide" relatedGuide={guide.headerLink ?? "guides"} />
      <main id="main" className={`${styles.guide} ${styles.wrap}`}>
        <article>
          <nav className={styles.breadcrumb} aria-label="Breadcrumb">
            <a href="/">Home</a>
            <span aria-hidden="true">/</span>
            <a href="/guides">Guides</a>
            <span aria-hidden="true">/</span>
            <span aria-current="page">
              {guide.breadcrumbTitle ?? guide.shortTitle}
            </span>
          </nav>

          <header className={styles.guideHeader}>
            <span className={styles.eyebrow}>{guide.eyebrow}</span>
            <h1>{guide.h1}</h1>
            <p className={styles.lead}>{guide.lead}</p>
            {guide.quickFacts.length ? (
              <ul className={styles.facts} aria-label="Key points">
                {guide.quickFacts.map((fact) => (
                  <li key={fact} className={styles.fact}>
                    {fact}
                  </li>
                ))}
              </ul>
            ) : null}
          </header>

          <div className={styles.guideContent}>
            <GuideSections sections={guide.introSections ?? []} />

            {guide.comparison ? (
              <section
                className={styles.section}
                aria-labelledby="comparison-title"
              >
                <h2 id="comparison-title">{guide.comparison.heading}</h2>
                <p>{guide.comparison.intro}</p>
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th scope="col">Feature</th>
                        <th scope="col" className={styles.rmCol}>
                          RecurMail
                        </th>
                        <th scope="col">{guide.comparison.otherName}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {guide.comparison.rows.map((row) => (
                        <tr key={row.feature}>
                          <th scope="row">{row.feature}</th>
                          <td className={styles.rmCell}>{row.recurmail}</td>
                          <td>{row.other}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {guide.comparison.footnote ? (
                  <p className={styles.footnote}>{guide.comparison.footnote}</p>
                ) : null}
              </section>
            ) : null}

            {guide.templates?.length ? (
              <section
                className={styles.section}
                aria-labelledby="templates-title"
              >
                <h2 id="templates-title">Copy-paste email templates</h2>
                <p>
                  Copy a template, replace the bracketed placeholders, and paste
                  it directly into RecurMail. Every email sends from your own
                  Gmail address with zero branding.
                </p>
                <div className={styles.templatesGrid}>
                  {guide.templates.map((tpl) => (
                    <div key={tpl.title} className={styles.templateCard}>
                      <div className={styles.templateHead}>
                        <div className={styles.templateMeta}>
                          <h3 className={styles.templateTitle}>{tpl.title}</h3>
                          <span className={styles.templateBadge}>
                            {tpl.badge}
                          </span>
                        </div>
                        <CopyTemplateButton
                          subject={tpl.subject}
                          body={tpl.body}
                        />
                      </div>
                      <div className={styles.templateFields}>
                        <div className={styles.templateRow}>
                          <strong>To</strong>
                          <span>{tpl.to}</span>
                        </div>
                        <div className={styles.templateRow}>
                          <strong>Subject</strong>
                          <span>{tpl.subject}</span>
                        </div>
                        <div className={styles.templateRow}>
                          <strong>Schedule</strong>
                          <span>{tpl.schedule}</span>
                        </div>
                        <pre className={styles.templateBody}>{tpl.body}</pre>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {guide.steps?.length ? (
              <section className={styles.section} aria-labelledby="steps-title">
                <h2 id="steps-title">
                  {guide.stepsHeading ?? "How to set it up"}
                </h2>
                <GuideSteps steps={guide.steps} />
                {guide.stepsNote ? <GuideNote text={guide.stepsNote} /> : null}
              </section>
            ) : null}

            <GuideSections sections={guide.sections} />

            <section className={styles.ctaCard} aria-labelledby="guide-cta">
              <h2 id="guide-cta">{guide.ctaHeading}</h2>
              <p>{guide.ctaBody}</p>
              <div className={styles.ctaActions}>
                <a
                  className={styles.ctaPrimary}
                  href="/auth/signin"
                  data-track="cta_click"
                  data-track-location="guide"
                  data-track-label={
                    guide.ctaTrackLabel ?? `create_free_account_${guide.slug}`
                  }
                >
                  Create free account
                </a>
                <a
                  className={styles.ctaSecondary}
                  href="/#how-it-works"
                  data-track={guide.ctaSecondary && "cta_click"}
                  data-track-location={guide.ctaSecondary && "guide"}
                  data-track-label={guide.ctaSecondary?.trackLabel}
                >
                  {guide.ctaSecondary?.text ?? "See how RecurMail works"}
                </a>
              </div>
            </section>

            {guide.faqs.length ? (
              <section className={styles.section} aria-labelledby="faq-title">
                <h2 id="faq-title">Frequently asked questions</h2>
                <div className={styles.faqList}>
                  {guide.faqs.map((faq, index) => (
                    <details
                      key={faq.question}
                      className={styles.faqItem}
                      open={index === 0}
                    >
                      <summary>{faq.question}</summary>
                      <p>{faq.answer}</p>
                    </details>
                  ))}
                </div>
              </section>
            ) : null}

            {related.length ? (
              <section
                className={styles.section}
                aria-labelledby="related-title"
              >
                <h2 id="related-title">
                  {guide.relatedHeading ?? "More Gmail recurring email guides"}
                </h2>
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
                  {guide.relatedLink ? (
                    <>
                      {guide.relatedLink.before}{" "}
                      <a
                        className={styles.textLink}
                        href={`/guides/${guide.relatedLink.slug}`}
                      >
                        {guide.relatedLink.text}
                      </a>{" "}
                      or{" "}
                    </>
                  ) : null}
                  <a className={styles.textLink} href="/guides">
                    {guide.relatedLink ? "browse" : "Browse"} all Gmail guides
                    &rarr;
                  </a>
                </p>
              </section>
            ) : null}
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
