// Reads an RSS or Atom feed and returns the newest items. Real data with no
// API keys. Config: { url, maxItems }
const decode = (s) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/<[^>]+>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&amp;/g, '&')
  .trim();

const tag = (block, name) => {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? decode(m[1]) : '';
};

export function parseFeed(xml) {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  return blocks.map((b) => ({
    title: tag(b, 'title'),
    link: tag(b, 'link') || (b.match(/<link[^>]*href="([^"]+)"/i)?.[1] ?? ''),
    date: tag(b, 'pubDate') || tag(b, 'updated') || tag(b, 'published'),
  })).filter((i) => i.title);
}

export default {
  type: 'feed',
  label: 'News / RSS feed reader',
  description: 'Pulls the latest items from any RSS or Atom feed (news, blogs, release notes, job boards). No API keys needed.',
  configFields: [
    { key: 'url', label: 'Feed URL', type: 'text', required: true, placeholder: 'https://hnrss.org/frontpage' },
    { key: 'maxItems', label: 'Items to return', type: 'number', default: 10 },
  ],
  async run({ agent, input, log, signal }) {
    const url = input?.trim()?.startsWith('http') ? input.trim() : agent.config?.url;
    if (!url) throw new Error('No feed URL configured');
    const max = Number(agent.config?.maxItems) || 10;
    log('info', `GET ${url}`);
    const res = await fetch(url, {
      signal: AbortSignal.any([AbortSignal.timeout(20_000), ...(signal ? [signal] : [])]),
      headers: { 'user-agent': 'AgentDashboard-Feed/1.0', accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' },
    });
    if (!res.ok) throw new Error(`Feed returned HTTP ${res.status}`);
    const items = parseFeed(await res.text()).slice(0, max);
    if (!items.length) throw new Error('No items found — is this an RSS/Atom feed?');
    log('info', `${items.length} items`);
    return { output: items.map((i, n) => `${n + 1}. ${i.title}\n   ${i.link}${i.date ? `\n   ${i.date}` : ''}`).join('\n\n') };
  },
};
