(() => {
  const MAX_CONTEXT_CHARS = 18_000;
  const EXCLUDED_SELECTOR = [
    "script", "style", "noscript", "template", "svg", "canvas",
    "nav", "footer", "aside", "form", "dialog",
    "[role='navigation']", "[role='contentinfo']", "[role='complementary']",
    "[aria-hidden='true']", "[hidden]"
  ].join(",");

  function isVisible(element) {
    if (!(element instanceof Element)) return true;
    const style = getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
  }

  function normalize(text) {
    return text
      .replace(/\u00a0/g, " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n[ \t]+/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/[ \t]{2,}/g, " ")
      .trim();
  }

  function visibleText(root) {
    const parts = [];
    const blockTags = new Set([
      "ARTICLE", "BLOCKQUOTE", "DIV", "H1", "H2", "H3", "H4", "H5", "H6",
      "LI", "MAIN", "P", "PRE", "SECTION", "TABLE", "TR"
    ]);

    function collect(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        parts.push(node.nodeValue || "");
        return;
      }
      if (!(node instanceof Element)) return;
      if (node !== root && (node.matches(EXCLUDED_SELECTOR) || !isVisible(node))) return;
      if (node.tagName === "BR") {
        parts.push("\n");
        return;
      }
      const block = blockTags.has(node.tagName);
      if (block) parts.push("\n");
      node.childNodes.forEach(collect);
      if (block) parts.push("\n");
    }

    collect(root);
    return normalize(parts.join(""));
  }

  function chooseMainRoot(doc) {
    const candidates = [
      ...doc.querySelectorAll("article, main, [role='main']"),
      doc.body
    ].filter(Boolean);

    return candidates
      .map((element) => ({ element, text: visibleText(element) }))
      .filter(({ text }) => text.length > 0)
      .sort((a, b) => {
        const aPreferred = a.element.matches?.("article, main, [role='main']") ? 1 : 0;
        const bPreferred = b.element.matches?.("article, main, [role='main']") ? 1 : 0;
        return bPreferred - aPreferred || b.text.length - a.text.length;
      })[0] ?? { element: doc.body, text: "" };
  }

  function truncate(text, maxChars = MAX_CONTEXT_CHARS) {
    if (text.length <= maxChars) return { text, truncated: false };
    const slice = text.slice(0, maxChars);
    const boundary = Math.max(slice.lastIndexOf("\n"), slice.lastIndexOf("。"), slice.lastIndexOf(". "));
    return {
      text: slice.slice(0, boundary > maxChars * 0.7 ? boundary + 1 : maxChars).trim(),
      truncated: true
    };
  }

  function extractPage(doc = document, maxChars = MAX_CONTEXT_CHARS) {
    const result = chooseMainRoot(doc);
    return {
      ...truncate(result.text, maxChars),
      title: doc.title || "未命名页面",
      url: doc.location?.href ?? ""
    };
  }

  function extractSelection(selection = document.getSelection(), maxChars = MAX_CONTEXT_CHARS) {
    const text = normalize(selection?.toString() ?? "");
    return truncate(text, maxChars);
  }

  globalThis.SafariAIExtractor = {
    extractPage,
    extractSelection,
    normalize,
    visibleText,
    MAX_CONTEXT_CHARS
  };
})();
