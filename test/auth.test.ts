import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	base64url,
	pkceChallenge,
	redirectUri,
	safeRedirectPath,
	siteOrigin
} from '../src/lib/server/auth.ts';

test('safeRedirectPath allows internal paths with query and hash', () => {
	assert.equal(safeRedirectPath('/'), '/');
	assert.equal(safeRedirectPath('/blog/layerstream-orin-nano-benchmarks'), '/blog/layerstream-orin-nano-benchmarks');
	assert.equal(safeRedirectPath('/services?tab=ai#faq'), '/services?tab=ai#faq');
});

test('safeRedirectPath rejects external origins, protocol-relative, and slash-backslash tricks', () => {
	for (const bad of [
		null,
		'',
		'https://evil.example/steal',
		'//evil.example/steal',
		'/\\evil.example/steal',
		'/\t/evil.example/steal',
		'/..//evil.example',
		'javascript:alert(1)',
		'relative/without/slash'
	]) {
		assert.equal(safeRedirectPath(bad), '/', `expected ${JSON.stringify(bad)} -> "/"`);
	}
});

test('pkceChallenge matches RFC 7636 S256 test vector', async () => {
	const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
	assert.equal(await pkceChallenge(verifier), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('base64url strips padding and uses URL-safe alphabet', () => {
	assert.equal(base64url(new Uint8Array([251, 255, 190])), '-_--');
	assert.equal(base64url(new Uint8Array([251, 255])), '-_8');
});

test('siteOrigin and redirectUri default to production origin and honor AUTH_SITE_ORIGIN', () => {
	const baseEnv = {
		AUTHENTIK_CLIENT_ID: 'cid',
		AUTHENTIK_CLIENT_SECRET: 'csec',
		AUTH_SESSION_SECRET: 'ssec'
	};
	assert.equal(siteOrigin(baseEnv), 'https://kleinbem.dev');
	assert.equal(redirectUri(baseEnv), 'https://kleinbem.dev/auth/callback');

	const localEnv = { ...baseEnv, AUTH_SITE_ORIGIN: 'http://localhost:5173' };
	assert.equal(siteOrigin(localEnv), 'http://localhost:5173');
	assert.equal(redirectUri(localEnv), 'http://localhost:5173/auth/callback');
});
