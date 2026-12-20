import type { RequestHandler } from './$types';
import { getPosts } from '#lib/blog/index.js';
import { site } from '#lib/data/site.js';

export const prerender = true;

const SITE_ORIGIN = 'https://www.kleinbem.dev';

function escapeXml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

export const GET: RequestHandler = async () => {
	const posts = getPosts();
	const items = posts
		.map((post) => {
			const link = `${SITE_ORIGIN}/blog/${post.slug}`;
			return [
				'    <item>',
				`      <title>${escapeXml(post.title)}</title>`,
				`      <link>${escapeXml(link)}</link>`,
				`      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
				`      <pubDate>${post.pubDate.toUTCString()}</pubDate>`,
				`      <description>${escapeXml(post.description)}</description>`,
				'    </item>'
			].join('\n');
		})
		.join('\n');

	const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(`${site.name} — Blog`)}</title>
    <link>${SITE_ORIGIN}/blog</link>
    <description>${escapeXml(site.tagline)}</description>
    <language>en</language>
    <atom:link href="${SITE_ORIGIN}/rss.xml" rel="self" type="application/rss+xml" />
${items}
  </channel>
</rss>
`;

	return new Response(body, {
		headers: {
			'Content-Type': 'application/rss+xml; charset=utf-8',
			'Access-Control-Allow-Origin': '*'
		}
	});
};
