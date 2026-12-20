import type { RequestHandler } from './$types';
import { getPost, getPosts } from '#lib/blog/index.js';

export const prerender = false;

const SITE_ORIGIN = 'https://www.kleinbem.dev';

const CORS_HEADERS = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'GET, OPTIONS',
	'Cache-Control': 'public, max-age=3600'
};

function summarize(post: ReturnType<typeof getPosts>[number]) {
	return {
		slug: post.slug,
		title: post.title,
		description: post.description,
		pubDate: post.pubDate.toISOString(),
		url: `${SITE_ORIGIN}/blog/${post.slug}`,
		markdownUrl: `${SITE_ORIGIN}/blog/${post.slug}.md`
	};
}

export const GET: RequestHandler = async ({ url }) => {
	const slug = url.searchParams.get('slug');
	if (slug) {
		const post = getPost(slug);
		if (!post) {
			return Response.json({ error: `Post not found: ${slug}` }, { status: 404, headers: CORS_HEADERS });
		}
		return Response.json({ ...summarize(post), markdown: post.markdown }, { headers: CORS_HEADERS });
	}
	return Response.json({ posts: getPosts().map(summarize) }, { headers: CORS_HEADERS });
};

export const OPTIONS: RequestHandler = async () => new Response(null, { headers: CORS_HEADERS });
