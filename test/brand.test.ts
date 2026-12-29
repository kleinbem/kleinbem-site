import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brandField, brandPlatforms } from '../src/lib/data/brand.ts';
import { links } from '../src/lib/data/links.ts';
import { site } from '../src/lib/data/site.ts';

const allFields = brandPlatforms.flatMap((platform) =>
	platform.fields.map((field) => ({ platform: platform.id, ...field }))
);

test('platform ids are unique, and field ids are unique within a platform', () => {
	const platformIds = brandPlatforms.map((platform) => platform.id);
	assert.equal(new Set(platformIds).size, platformIds.length);
	for (const platform of brandPlatforms) {
		const fieldIds = platform.fields.map((field) => field.id);
		assert.equal(new Set(fieldIds).size, fieldIds.length, platform.id);
	}
});

test('every field fits its platform limit', () => {
	for (const field of allFields) {
		assert.notEqual(field.text.trim(), '', `${field.platform}/${field.id} is empty`);
		if (field.maxLength !== undefined) {
			// Platforms count code points, not UTF-16 units.
			const length = [...field.text].length;
			assert.ok(
				length <= field.maxLength,
				`${field.platform}/${field.id} is ${length} chars, limit ${field.maxLength}`
			);
		}
	}
});

test('a platform without fields still says what to do', () => {
	for (const platform of brandPlatforms) {
		assert.ok(platform.fields.length > 0 || (platform.steps?.length ?? 0) > 0, platform.id);
		assert.equal(new URL(platform.editUrl).protocol, 'https:', platform.id);
	}
});

test('a public profile link is https and is one the site shows on /links', () => {
	const shown = new Set(links.map((link) => link.url));
	const withProfile = brandPlatforms.filter((platform) => platform.profileUrl !== undefined);
	assert.ok(withProfile.length >= 10);
	for (const platform of withProfile) {
		assert.equal(new URL(platform.profileUrl ?? '').protocol, 'https:', platform.id);
		assert.ok(shown.has(platform.profileUrl ?? ''), platform.id);
	}
	const urls = withProfile.map((platform) => platform.profileUrl);
	assert.equal(new Set(urls).size, urls.length);
});

test('bios carry the evergreen role and maintainer wording', () => {
	for (const [platformId, fieldId] of [
		['linkedin', 'headline'],
		['x', 'bio'],
		['devto', 'bio']
	] as const) {
		assert.ok(brandField(platformId, fieldId).includes(site.role), `${platformId}/${fieldId}`);
	}
	for (const field of allFields.filter((candidate) => candidate.id === 'bio')) {
		assert.match(field.text, /Mesh-LLM (and|&) Nixpkgs maintainer/, `${field.platform}/bio`);
	}
});

test('no field carries a phone number', () => {
	// Private contact data lives only in ~/.config/kleinbem/private_contact.json.
	const phone = /\+\d[\d\s().-]{7,}\d|\b0\d{2,4}[\s-]\d{3,}[\s-]?\d{3,}\b/;
	for (const field of allFields) {
		assert.doesNotMatch(field.text, phone, `${field.platform}/${field.id}`);
	}
});

test('brandField throws on an unknown field instead of returning empty copy', () => {
	assert.throws(() => brandField('github', 'nope'), /No brand field github\/nope/);
	assert.throws(() => brandField('nope', 'bio'), /No brand field nope\/bio/);
});
