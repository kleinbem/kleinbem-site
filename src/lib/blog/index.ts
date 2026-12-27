import { parseBlogPost, sortPublishedPosts, type BlogPost } from './parse.js';

export type { BlogPost };

// eager + ?raw so parsing happens at module-eval time, synchronously — these
// routes are all prerendered, so this only ever runs at build time.
const modules = import.meta.glob('./posts/*.md', {
	eager: true,
	query: '?raw',
	import: 'default'
}) as Record<string, string>;

const posts: BlogPost[] = Object.entries(modules).map(([path, raw]) => {
	const slug = path.replace('./posts/', '').replace(/\.md$/, '');
	return parseBlogPost(slug, raw);
});

export function getPosts(): BlogPost[] {
	return sortPublishedPosts(posts);
}

export function getPost(slug: string): BlogPost | undefined {
	return posts.find((p) => p.slug === slug && !p.draft);
}
