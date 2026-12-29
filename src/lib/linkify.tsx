import React from 'react';

// Owner's 2026-12-29 request: anywhere free text is typed (Daily Log entries, task comments,
// task descriptions, brief answers, client notes, report previews...) a pasted link currently
// renders as plain text — she has to select/copy it and open a new tab herself. This turns any
// http(s):// or www. URL found inside a plain string into a real clickable <a target="_blank">,
// without touching anything else in the surrounding text.
//
// Scope deliberately stays "find a URL inside plain text" rather than full markdown — these are
// free-text fields (not markdown editors), so only autodetected links are rendered as code, not
// (for example) a line starting with '#' turned into a heading.
const URL_REGEX = /((?:https?:\/\/|www\.)[^\s]+)/gi;
// Trailing characters almost never belong to the URL itself (a period ending a sentence, a comma
// before the next clause, a closing bracket/quote that isn't actually part of the link) — strip
// them from the link and render them as plain text right after it.
const TRAILING_PUNCTUATION_REGEX = /[.,;:!?)\]}'"]+$/;

/**
 * Renders `text` with any http(s)/www URL inside it turned into a clickable link that opens in a
 * new tab. Safe to pass directly wherever a plain string was rendered before
 * (e.g. `<p>{linkifyText(log.summary_text)}</p>`) — returns the original text unchanged when no
 * link is found.
 */
export function linkifyText(text: string | null | undefined): React.ReactNode {
  if (!text) return text;
  if (!URL_REGEX.test(text)) return text;
  // .test() above advanced the regex's lastIndex (it's global) — reset before using it again.
  URL_REGEX.lastIndex = 0;

  const parts = text.split(URL_REGEX);
  // String.split with a single capturing group alternates: [plain, match, plain, match, ...] —
  // odd indices are always the captured URLs.
  return (
    <>
      {parts.map((part, i) => {
        if (i % 2 === 0) {
          return part ? <React.Fragment key={i}>{part}</React.Fragment> : null;
        }
        const trailingMatch = part.match(TRAILING_PUNCTUATION_REGEX);
        const trailing = trailingMatch ? trailingMatch[0] : '';
        const url = trailing ? part.slice(0, part.length - trailing.length) : part;
        if (!url) return <React.Fragment key={i}>{part}</React.Fragment>;
        const href = /^https?:\/\//i.test(url) ? url : `https://${url}`;
        return (
          <React.Fragment key={i}>
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="text-purple-400 underline hover:text-purple-300 break-all"
            >
              {url}
            </a>
            {trailing}
          </React.Fragment>
        );
      })}
    </>
  );
}
