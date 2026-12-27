import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const REPO_ROOT = new URL('../', import.meta.url);

const PINNED_FILES = [
	'AGENTS.md',
	'.mcp.json',
	'.agents/skills/svelte-code-writer/SKILL.md',
	'.claude/agents/svelte-file-editor.md'
] as const;

const PIN_PATTERN = /@sveltejs\/mcp@([^\s"'`<>)]+)/g;
const SEMVER_EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

test('@sveltejs/mcp is pinned to the same exact version across all four agent config files', () => {
	const versionsByFile = new Map<string, string[]>();

	for (const relPath of PINNED_FILES) {
		const content = readFileSync(new URL(relPath, REPO_ROOT), 'utf8');
		const versions = [...content.matchAll(PIN_PATTERN)].map((m) => m[1]);
		assert.ok(versions.length > 0, `expected at least one @sveltejs/mcp@<version> pin in ${relPath}`);
		for (const version of versions) {
			assert.match(
				version,
				SEMVER_EXACT,
				`expected exact semver pin in ${relPath}, got @sveltejs/mcp@${version}`
			);
		}
		versionsByFile.set(relPath, versions);
	}

	const uniqueVersions = new Set([...versionsByFile.values()].flat());
	assert.equal(
		uniqueVersions.size,
		1,
		`expected identical @sveltejs/mcp pin across all files, found: ${JSON.stringify(Object.fromEntries(versionsByFile))}`
	);
});
