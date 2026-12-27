import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseBlogPost, sortPublishedPosts } from '../src/lib/blog/parse.ts';

test('parseBlogPost parses frontmatter, renders HTML, and enforces required fields', () => {
	const post = parseBlogPost(
		'hello',
		`---\ntitle: Hello World\ndescription: A short intro\npubDate: 2026-12-01\n---\n\n# Heading\n\nBody text.\n`
	);
	assert.equal(post.slug, 'hello');
	assert.equal(post.title, 'Hello World');
	assert.equal(post.draft, false);
	assert.match(post.html, /<h1>Heading<\/h1>/);

	assert.throws(() => parseBlogPost('bad', '---\ntitle: Only title\n---\nBody'), /missing required/);
	assert.throws(
		() => parseBlogPost('bad-date', '---\ntitle: T\ndescription: D\npubDate: not-a-date\n---\nBody'),
		/invalid pubDate/
	);
});

test('sortPublishedPosts filters drafts and sorts newest-first', () => {
	const older = parseBlogPost('old', '---\ntitle: Old\ndescription: D\npubDate: 2026-01-01\n---\nA');
	const newer = parseBlogPost('new', '---\ntitle: New\ndescription: D\npubDate: 2026-06-01\n---\nB');
	const draft = parseBlogPost(
		'wip',
		'---\ntitle: WIP\ndescription: D\npubDate: 2026-12-01\ndraft: true\n---\nC'
	);

	assert.deepEqual(
		sortPublishedPosts([older, draft, newer]).map((p) => p.slug),
		['new', 'old']
	);
});

test('all tracked blog posts in src/lib/blog/posts/ parse cleanly', () => {
	const postsDir = new URL('../src/lib/blog/posts/', import.meta.url);
	const files = readdirSync(postsDir).filter((f) => f.endsWith('.md'));
	assert.ok(files.length >= 2, 'expected published blog posts');
	for (const file of files) {
		const slug = file.replace(/\.md$/, '');
		const raw = readFileSync(join(postsDir.pathname, file), 'utf8');
		const post = parseBlogPost(slug, raw);
		assert.ok(post.title.length > 0);
		assert.ok(post.html.length > 0);
	}
});
