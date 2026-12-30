import type { HiringPostSelection } from '../lib/hiring-post';

const POST = '.feed-shared-update-v2, [data-urn^="urn:li:activity"], article';
const POST_BODY = '.update-components-text, .feed-shared-update-v2__description, .feed-shared-inline-show-more-text, .attributed-text-segment-list__content';

export function readHiringPostSelection(doc: Document): HiringPostSelection | null {
  const selection = doc.defaultView?.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const text = selection.toString().trim();
  if (!text) return null;

  const range = selection.getRangeAt(0);
  const element = (node: Node) => node.nodeType === 1 ? node as Element : node.parentElement;
  const start = element(range.startContainer);
  const end = element(range.endContainer);
  const post = start?.closest(POST);
  const postBody = post && post === end?.closest(POST) ? post.querySelector<HTMLElement>(POST_BODY) : null;
  const scope = element(range.commonAncestorContainer);
  const anchors = [start?.closest('a[href]'), ...Array.from(postBody?.querySelectorAll('a[href]') ?? []), ...Array.from(scope?.querySelectorAll('a[href]') ?? [])];
  const links = [...new Set(anchors)].filter((a): a is HTMLAnchorElement =>
    Boolean(a && (postBody?.contains(a) || range.intersectsNode(a))),
  ).slice(0, 30).map((anchor) => ({ url: anchor.href, label: anchor.textContent?.trim() ?? '' }));

  const bodyText = (postBody?.innerText ?? postBody?.textContent)?.trim();
  const context = bodyText && bodyText !== text ? `${text}\n\n${bodyText}` : text;
  return { text: context.slice(0, 11000), links };
}
