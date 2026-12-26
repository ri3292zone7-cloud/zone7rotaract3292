/* Pure formatting, sanitisation and validation helpers for /api/send-mail.
   Zero external dependencies so both the Vercel function and unit tests
   can import it directly. */

export const MAX_ATTACHMENTS = 5;
export const MAX_TOTAL_BYTES = Math.floor(2.5 * 1024 * 1024);
export const MAX_HTML_LENGTH = 24000;
export const MAX_TEXT_LENGTH = 4000;

export const ALLOWED_EXTS = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation"
};

const ALLOWED_TAGS = new Set([
  "b", "strong", "i", "em", "u", "s", "strike", "del",
  "blockquote", "ul", "ol", "li", "a", "br", "p", "div"
]);
const VOID_TAGS = new Set(["br"]);
const SKIP_BLOCK_TAGS = new Set([
  "script", "style", "iframe", "object", "embed",
  "svg", "math", "noscript", "template", "head", "title"
]);

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " "
};

export function escapeHtml(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[ch]);
}

function decodeEntitiesOnce(text) {
  return String(text || "").replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (full, body) => {
    const low = body.toLowerCase();
    if (NAMED_ENTITIES[low] !== undefined) return NAMED_ENTITIES[low];
    if (low.startsWith("#x")) {
      const code = parseInt(low.slice(2), 16);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }
      return full;
    }
    if (low.startsWith("#")) {
      const code = parseInt(low.slice(1), 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }
      return full;
    }
    return full;
  });
}

/* Single-line field clipper: strips CR/LF/tabs so header injection is impossible. */
export function clipLine(value, max) {
  return String(value == null ? "" : value)
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, max);
}

export function clipText(value, max) {
  return String(value == null ? "" : value)
    .replace(/\r\n?/g, "\n")
    .trim()
    .slice(0, max);
}

/* Only allow http:, https:, and mailto: URLs. */
export function sanitizeHref(raw) {
  if (raw == null) return null;
  const decoded = decodeEntitiesOnce(String(raw));
  const cleaned = decoded.replace(/[\u0000-\u001f\u007f\s]+/g, "");
  if (!cleaned) return null;
  if (/^https?:\/\/[^/\s]/i.test(cleaned)) return cleaned;
  if (/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(cleaned)) return cleaned;
  return null;
}

function findTagEnd(input, start) {
  let quote = null;
  for (let i = start + 1; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

function extractHref(attrStr) {
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    if (m[1].toLowerCase() === "href") {
      return m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : m[4]);
    }
  }
  return null;
}

function openTagHtml(tag, attrStr) {
  if (tag === "a") {
    const href = sanitizeHref(extractHref(attrStr));
    if (!href) return null;
    return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" style="color:#A80F52;">`;
  }
  if (tag === "blockquote") {
    return '<blockquote style="margin:8px 0;padding:4px 0 4px 12px;border-left:3px solid #E11A6E;color:#444;">';
  }
  if (tag === "p") {
    return '<p style="margin:0 0 8px;">';
  }
  if (tag === "ul" || tag === "ol") {
    return `<${tag} style="margin:6px 0 8px;padding-left:22px;">`;
  }
  return `<${tag}>`;
}

export function sanitizeEmailHtml(rawHtml) {
  const input = String(rawHtml == null ? "" : rawHtml).slice(0, MAX_HTML_LENGTH);
  let out = "";
  let i = 0;
  let skipDepth = 0;
  const openStack = [];

  while (i < input.length) {
    if (input[i] === "<") {
      if (input.startsWith("<!--", i)) {
        const end = input.indexOf("-->", i + 4);
        i = end === -1 ? input.length : end + 3;
        continue;
      }
      const end = findTagEnd(input, i);
      if (end === -1) {
        if (skipDepth === 0) out += "&lt;";
        i += 1;
        continue;
      }
      const rawTag = input.slice(i + 1, end).trim();
      i = end + 1;
      if (!rawTag) continue;

      const isClose = rawTag[0] === "/";
      const body = isClose ? rawTag.slice(1).trim() : rawTag;
      const selfClosing = !isClose && body.endsWith("/");
      const match = /^([a-zA-Z][a-zA-Z0-9]*)/.exec(body);
      if (!match) continue;

      const tag = match[1].toLowerCase();
      if (SKIP_BLOCK_TAGS.has(tag)) {
        if (isClose) {
          if (skipDepth > 0) skipDepth -= 1;
        } else if (!selfClosing) {
          skipDepth += 1;
        }
        continue;
      }
      if (skipDepth > 0) continue;
      if (!ALLOWED_TAGS.has(tag)) continue;

      if (VOID_TAGS.has(tag)) {
        if (!isClose) out += "<br>";
        continue;
      }

      if (isClose) {
        const idx = openStack.lastIndexOf(tag);
        if (idx === -1) continue;
        while (openStack.length > idx) {
          out += `</${openStack.pop()}>`;
        }
        continue;
      }

      const attrStr = body.slice(match[0].length);
      const rendered = openTagHtml(tag, attrStr);
      if (!rendered) continue;
      out += rendered;
      if (!selfClosing) openStack.push(tag);
    } else {
      const next = input.indexOf("<", i);
      const chunk = next === -1 ? input.slice(i) : input.slice(i, next);
      i = next === -1 ? input.length : next;
      if (skipDepth === 0) {
        out += escapeHtml(decodeEntitiesOnce(chunk));
      }
    }
  }

  while (openStack.length > 0) {
    out += `</${openStack.pop()}>`;
  }
  return out;
}

export function htmlToPlainText(safeHtml) {
  const withBreaks = String(safeHtml || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|blockquote|ul|ol)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<\/li>/gi, "")
    .replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href, label) => {
      const cleanLabel = label.replace(/<[^>]+>/g, "").trim();
      const url = decodeEntitiesOnce(href);
      if (!cleanLabel || cleanLabel === url || url === "mailto:" + cleanLabel) return cleanLabel || url;
      return `${cleanLabel} (${url})`;
    })
    .replace(/<[^>]+>/g, "");

  return decodeEntitiesOnce(withBreaks)
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function normalizeSignature(raw) {
  if (!raw || typeof raw !== "object") return null;
  const role = clipLine(raw.role, 120);
  const phone = clipLine(raw.phone, 40);
  const linkRaw = clipLine(raw.link, 200);
  if (!role && !phone && !linkRaw) return null;

  const linkHref = sanitizeHref(linkRaw);
  const safeHref = linkHref && /^https?:\/\//i.test(linkHref) ? linkHref : null;

  const textLines = [];
  if (role) textLines.push(role);
  if (phone) textLines.push(phone);
  if (linkRaw) textLines.push(linkRaw);

  const htmlParts = [];
  if (role) htmlParts.push(`<div style="font-weight:700; color:#1B1836;">${escapeHtml(role)}</div>`);
  if (phone) htmlParts.push(`<div>${escapeHtml(phone)}</div>`);
  if (linkRaw) {
    htmlParts.push(
      safeHref
        ? `<div><a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer" style="color:#A80F52;">${escapeHtml(linkRaw)}</a></div>`
        : `<div>${escapeHtml(linkRaw)}</div>`
    );
  }

  return {
    role,
    phone,
    link: linkRaw,
    linkHref: safeHref,
    textLines,
    html: `<div style="margin-top:14px; padding-top:12px; border-top:1px solid #E6DDD0; font-size:13px; line-height:1.55; color:#555;">${htmlParts.join("")}</div>`
  };
}

function sanitizeFilename(name) {
  const base = String(name == null ? "" : name).split(/[\\/]/).pop() || "";
  return base
    .replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function extOf(filename) {
  const dot = filename.lastIndexOf(".");
  return dot <= 0 ? "" : filename.slice(dot).toLowerCase();
}

export function validateAttachments(rawList) {
  if (rawList == null) return { ok: true, attachments: [], totalBytes: 0 };
  if (!Array.isArray(rawList)) return { ok: false, reason: "bad attachments" };
  if (rawList.length > MAX_ATTACHMENTS) return { ok: false, reason: "too many attachments" };

  const attachments = [];
  let totalBytes = 0;

  for (const item of rawList) {
    if (!item || typeof item !== "object") return { ok: false, reason: "bad attachment" };
    const filename = sanitizeFilename(item.name);
    const ext = extOf(filename);
    const contentType = ALLOWED_EXTS[ext];
    if (!filename || !contentType) return { ok: false, reason: "unsupported file type" };

    if (typeof item.data !== "string") return { ok: false, reason: "bad attachment data" };
    const comma = item.data.startsWith("data:") ? item.data.indexOf(",") : -1;
    const rawB64 = (comma >= 0 ? item.data.slice(comma + 1) : item.data).replace(/\s+/g, "");
    if (!rawB64 || rawB64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(rawB64)) {
      return { ok: false, reason: "bad attachment encoding" };
    }

    const content = Buffer.from(rawB64, "base64");
    if (content.length === 0) return { ok: false, reason: "empty attachment" };
    totalBytes += content.length;
    if (totalBytes > MAX_TOTAL_BYTES) return { ok: false, reason: "attachments too large" };

    attachments.push({ filename, content, contentType });
  }

  return { ok: true, attachments, totalBytes };
}
