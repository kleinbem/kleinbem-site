import matter from 'gray-matter';
import { marked } from 'marked';

export type BlogPost = {
	slug: string;
	title: string;
	description: string;
	pubDate: Date;
	draft: boolean;
	markdown: string;
	html: string;
};

export function parseBlogPost(slug: string, raw: string): BlogPost {
	const { data, content } = matter(raw);
	if (typeof data.title !== 'string' || typeof data.description !== 'string' || !data.pubDate) {
		throw new Error(
			`blog post "${slug}" is missing required frontmatter (title/description/pubDate)`
		);
	}
	const pubDate = new Date(data.pubDate);
	if (Number.isNaN(pubDate.valueOf())) {
		throw new Error(`blog post "${slug}" has an invalid pubDate: ${JSON.stringify(data.pubDate)}`);
	}
	return {
		slug,
		title: data.title,
		description: data.description,
		pubDate,
		draft: data.draft === true,
		markdown: content.trim(),
		html: marked.parse(content, { async: false }) as string
	};
}

export function sortPublishedPosts(posts: readonly BlogPost[]): BlogPost[] {
	return posts.filter((p) => !p.draft).sort((a, b) => b.pubDate.valueOf() - a.pubDate.valueOf());
}
