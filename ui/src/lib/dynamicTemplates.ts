/**
 * An address is built with percent-encoding, which turns {{$uuid}} into %7B%7B%24uuid%7D%7D. This turns such a template back into
 * its readable form so the main process can fill it in (it then encodes the value it puts there).
 */
export function restoreTemplates(url: string): string {
  return url.replace(/%7B%7B(?:\+|%20)*(?:%24|\$)[\s\S]*?%7D%7D/gi, (match) => {
    try { return decodeURIComponent(match.replace(/\+/g, ' ')); } catch { return match; }
  });
}
