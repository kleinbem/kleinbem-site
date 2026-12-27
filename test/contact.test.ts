import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	CONTACT_FIELD_LIMITS,
	buildContactEmail,
	parseContactBody,
	validateContactFields
} from '../src/lib/server/contact.ts';

test('parseContactBody accepts valid payloads and rejects non-objects, bad types, and overlong fields', () => {
	assert.deepEqual(
		parseContactBody({ name: 'Ada', email: 'ada@example.com', message: 'Hi', extra: 123 }),
		{ name: 'Ada', email: 'ada@example.com', message: 'Hi' }
	);
	assert.equal(parseContactBody(null), null);
	assert.equal(parseContactBody([]), null);
	assert.equal(parseContactBody({ name: 42 }), null);
	assert.equal(parseContactBody({ name: 'a'.repeat(CONTACT_FIELD_LIMITS.name + 1) }), null);
});

test('validateContactFields trims whitespace, rejects invalid emails, and strips CR/LF from headers', () => {
	assert.equal(validateContactFields({ name: '   ', email: 'a@b.co', message: 'hi' }), null);
	assert.equal(validateContactFields({ name: 'Ada', email: 'not-an-email', message: 'hi' }), null);
	assert.equal(validateContactFields({ name: 'Ada', email: 'a@b.co', message: '   ' }), null);

	const valid = validateContactFields({
		name: 'Ada\r\nBcc: evil@example.com',
		email: '  ada@example.com  ',
		message: '  Hello world  '
	});
	assert.ok(valid);
	assert.equal(valid.name, 'Ada Bcc: evil@example.com');
	assert.equal(valid.email, 'ada@example.com');
	assert.equal(valid.message, 'Hello world');

	const emailPayload = buildContactEmail(valid);
	assert.ok(!/[\r\n]/.test(emailPayload.subject));
	assert.equal(emailPayload.reply_to, 'ada@example.com');
});
