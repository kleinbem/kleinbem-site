import { error } from '@sveltejs/kit';
import { getPost, getPosts } from '#lib/blog/index.js';
import type { EntryGenerator, RequestHandler } from './$types';

export const prerender = true;

const SITE_ORIGIN = 'https://www.kleinbem.dev';

export const entries: EntryGenerator = () => {
	return getPosts().map((p) => ({ slug: p.slug }));
};

export const GET: RequestHandler = async ({ params }) => {
	const post = getPost(params.slug);
	if (!post) error(404, 'Post not found');

	const date = post.pubDate.toISOString().slice(0, 10);
	const body = [
		`# ${post.title}`,
		'',
		`> ${post.description}`,
		'',
		`Published: ${date} | Canonical: ${SITE_ORIGIN}/blog/${post.slug}`,
		'',
		post.markdown,
		''
	].join('\n');

	return new Response(body, {
		headers: {
			'Content-Type': 'text/markdown; charset=utf-8',
			'Access-Control-Allow-Origin': '*'
		}
	});
};
