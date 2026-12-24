/**
 * Rewrites relative `url(...)` references inside a CSS rule string against the
 * stylesheet's original href so @font-face / background URLs stay valid when
 * inlined into a <style> tag inside html2canvas-pro's cloned document.
 */
function rewriteRelativeCssUrls(cssText: string, baseHref: string): string {
  return cssText.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (full, quote, rawUrl) => {
    const trimmed = String(rawUrl || "").trim();
    if (
      !trimmed ||
      trimmed.startsWith("data:") ||
      trimmed.startsWith("blob:") ||
      trimmed.startsWith("http:") ||
      trimmed.startsWith("https:") ||
      trimmed.startsWith("//") ||
      trimmed.startsWith("#") ||
      trimmed.startsWith("/")
    ) {
      return full;
    }
    try {
      const resolved = new URL(trimmed, baseHref).href;
      return `url(${quote}${resolved}${quote})`;
    } catch {
      return full;
    }
  });
}

/**
 * Copies all already-loaded same-origin CSS rules from `document.styleSheets`
 * into an inline <style> tag inside `clonedDoc.head` and removes same-origin
 * <link rel="stylesheet"> elements from `clonedDoc`.
 *
 * Prevents html2canvas-pro's hidden iframe from re-fetching stale
 * `/_next/static/css/<old-hash>.css` files that return HTTP 404 after a
 * Cloud Run deployment while a user still has an older browser tab open.
 * Cross-origin stylesheets (e.g. Google Fonts CDN) are left untouched.
 */
export function inlineLoadedStylesheetsIntoClone(clonedDoc: Document): void {
  if (typeof window === "undefined" || typeof document === "undefined" || !clonedDoc) {
    return;
  }

  try {
    const cssChunks: string[] = [];
    const sheets = Array.from(document.styleSheets || []);

    for (const sheet of sheets) {
      try {
        const rules = sheet.cssRules;
        if (!rules || rules.length === 0) continue;
        const baseHref = sheet.href || "";
        const ruleTexts: string[] = [];
        for (let i = 0; i < rules.length; i++) {
          const rawText = rules[i]?.cssText;
          if (!rawText) continue;
          ruleTexts.push(baseHref ? rewriteRelativeCssUrls(rawText, baseHref) : rawText);
        }
        if (ruleTexts.length > 0) {
          cssChunks.push(ruleTexts.join("\n"));
        }
      } catch {
        // Cross-origin stylesheet without CORS headers — leave its <link> untouched
      }
    }

    if (cssChunks.length === 0) return;

    const origin = window.location.origin;
    const links = Array.from(clonedDoc.querySelectorAll('link[rel~="stylesheet" i]'));
    for (const link of links) {
      const href = (link.getAttribute("href") || "").trim();
      let isSameOrigin = !href;
      if (href) {
        try {
          isSameOrigin = new URL(href, origin).origin === origin;
        } catch {
          isSameOrigin = false;
        }
      }
      if (isSameOrigin) {
        link.parentNode?.removeChild(link);
      }
    }

    const head = clonedDoc.head || clonedDoc.getElementsByTagName("head")[0];
    if (!head) return;

    // Remove previously cloned inline <style> tags if any duplicate rules could clash?
    // Wait: inlineLoadedStylesheetsIntoClone collects both <link> and <style> rules,
    // so append once with marker attribute.
    const existingStyle = head.querySelector('style[data-inlined-for-capture="true"]');
    if (existingStyle) {
      existingStyle.textContent = cssChunks.join("\n");
    } else {
      const styleEl = clonedDoc.createElement("style");
      styleEl.setAttribute("data-inlined-for-capture", "true");
      styleEl.textContent = cssChunks.join("\n");
      head.appendChild(styleEl);
    }
  } catch {
    // Never abort receipt capture on unexpected DOM/security errors
  }
}
