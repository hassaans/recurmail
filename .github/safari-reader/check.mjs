/**
 * Assert which pages Safari offers Reader on, using Safari's own detection.
 *
 * Safari decides whether Reader is available (and so whether "Use Reader
 * Automatically" can kick in on iOS) with an injected script embedded in the
 * OS. extract.py pulls that script out of the runner's macOS install at run
 * time; nothing from it is stored in this repository.
 *
 * Runs the extracted Apple Reader detector inside headless Playwright WebKit
 * so it works on self-hosted macOS runners without requiring interactive
 * Safari "Allow remote automation" permissions or opening a desktop window.
 *
 * Usage: node check.mjs <reader-script.js> <base-url> <path>=<yes|no> ...
 */
import { readFileSync } from "node:fs";
import { webkit } from "@playwright/test";

const [scriptPath, baseUrl, ...expectations] = process.argv.slice(2);
if (!scriptPath || !baseUrl || expectations.length === 0) {
  console.error(
    "Usage: node check.mjs <reader-script.js> <base-url> <path>=<yes|no> ...",
  );
  process.exit(1);
}

// Safari evaluates the source with bare global assignments allowed; drop the
// strict-mode directive so those assignments behave the same in page scope.
const source = readFileSync(scriptPath, "utf8").replace(
  /["']use strict["'];?/g,
  "",
);

const browser = await webkit.launch();
const failures = [];

try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  for (const item of expectations) {
    const [routePath, expected] = item.split("=");
    await page.goto(`${baseUrl.replace(/\/$/, "")}${routePath}`, {
      waitUntil: "load",
    });
    await page.waitForFunction(
      (targetPath) =>
        location.pathname === targetPath &&
        document.readyState === "complete" &&
        Boolean(document.querySelector("main")),
      routePath,
      { timeout: 30_000 },
    );
    await page.addScriptTag({ content: source });
    const result = await page.evaluate(() => {
      if (typeof globalThis.ReaderArticleFinder === "undefined") {
        return { error: "ReaderArticleFinder missing" };
      }
      const finder = new globalThis.ReaderArticleFinder(document);
      try {
        const node = finder.articleNode();
        const cls = node ? String(node.className).slice(0, 40) : "";
        const len = node ? (node.textContent || "").length : 0;
        const summary = node ? `${node.tagName}.${cls} (${len} chars)` : null;
        return {
          available: finder.isReaderModeAvailable(),
          articleNode: summary,
        };
      } catch (error) {
        return { error: `run: ${error.message}` };
      }
    });
    const detail = JSON.stringify(result);
    console.log(`${routePath}: ${detail} (expected available=${expected})`);
    if ("error" in result) {
      failures.push(`${routePath}: detector error ${result.error}`);
    } else if (result.available !== (expected === "yes")) {
      const got = result.available;
      failures.push(
        `${routePath}: Reader available=${got}, expected ${expected}`,
      );
    }
  }
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("Safari Reader availability matches expectations.");
