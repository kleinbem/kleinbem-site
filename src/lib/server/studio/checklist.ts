// The manual-profile checklist: every platform's paste copy, plus whether the
// owner has pasted the current version. "Done" stores a hash of the copy, so
// an entry turns stale by itself when the SSOT changes.
import { brandPlatforms, type BrandField, type BrandPlatform } from '#lib/data/brand.ts';
import {
	certifications,
	education,
	experience,
	languages,
	skills
} from '#lib/data/experience.ts';
import { site } from '#lib/data/site.ts';

export type ChecklistState = 'todo' | 'done' | 'stale';

export type ChecklistMark = { readonly hash: string; readonly at: string };

export type ChecklistEntry = {
	readonly platform: BrandPlatform;
	readonly hash: string;
	readonly state: ChecklistState;
	readonly doneAt: string | null;
};

async function sha256Hex(input: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
	return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

// LinkedIn has no copy of its own for roles: they come from /experience.
function roleFields(): BrandField[] {
	return experience.map((role) => ({
		id: `role:${role.period}`,
		label: `${role.title} · ${role.org} (${role.period})`,
		text: [role.summary, ...role.highlights.map((highlight) => `• ${highlight}`)].join('\n\n')
	}));
}

export function checklistPlatforms(): BrandPlatform[] {
	return brandPlatforms.map((platform) =>
		platform.id === 'linkedin'
			? { ...platform, fields: [...platform.fields, ...roleFields()] }
			: platform
	);
}

export function copyHash(platform: BrandPlatform): Promise<string> {
	// The label counts: a LinkedIn role carries its title and employer there.
	return sha256Hex(
		JSON.stringify([
			platform.fields.map((field) => [field.id, field.label, field.text]),
			platform.steps ?? []
		])
	);
}

export async function checklistEntries(
	marks: ReadonlyMap<string, ChecklistMark>
): Promise<ChecklistEntry[]> {
	return Promise.all(
		checklistPlatforms().map(async (platform) => {
			const hash = await copyHash(platform);
			const mark = marks.get(platform.id);
			const state: ChecklistState =
				mark === undefined ? 'todo' : mark.hash === hash ? 'done' : 'stale';
			return { platform, hash, state, doneAt: mark?.at ?? null };
		})
	);
}

// Changes whenever anything the CV is built from changes.
export function cvSsotHash(): Promise<string> {
	return sha256Hex(
		JSON.stringify({ site, experience, skills, education, certifications, languages })
	);
}
