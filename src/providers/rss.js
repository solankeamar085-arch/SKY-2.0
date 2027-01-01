import Parser from 'rss-parser';

const parser = new Parser({
  timeout: 15_000,
  headers: { 'User-Agent': 'SKY-2.0 Discord Notification Bot/2.0' },
});

export function normalizeFeedUrl(input) {
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only HTTP and HTTPS feed URLs are supported.');
  if (url.username || url.password) throw new Error('Feed URLs must not contain embedded credentials.');
  return url.toString();
}

export async function readFeed(input) {
  const url = normalizeFeedUrl(input);
  const feed = await parser.parseURL(url);
  const items = (feed.items || []).slice(0, 20).map((item) => ({
    id: String(item.guid || item.id || item.link || item.title || ''),
    title: String(item.title || 'New update').slice(0, 250),
    link: item.link || url,
    content: String(item.contentSnippet || item.summary || '').slice(0, 900),
    date: item.isoDate || item.pubDate || null,
  })).filter((item) => item.id);
  return { title: String(feed.title || url).slice(0, 200), url, items };
}
