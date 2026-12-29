// The profile-sync report as scripts/sync_profiles.py --json-report writes it
// (sync_profiles_lib/report.py). It arrives over HTTP, so it is parsed.
import { fail, ok, type Result } from './sql.ts';

export const FINDING_STATUSES = ['skipped', 'ok', 'updated', 'manual', 'drift', 'error'] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];
export const OVERALL_STATUSES = ['clean', 'drift', 'error'] as const;
export type OverallStatus = (typeof OVERALL_STATUSES)[number];

export type SyncFinding = { readonly status: FindingStatus; readonly message: string };
export type SyncPlatform = {
	readonly id: string;
	readonly status: FindingStatus;
	readonly findings: readonly SyncFinding[];
	// Findings the sync left out to keep the report small, least severe first.
	readonly omitted: number;
};
export type SyncReport = {
	readonly generatedAt: string;
	readonly overall: OverallStatus;
	readonly applied: boolean;
	readonly runUrl: string | null;
	readonly platforms: readonly SyncPlatform[];
};

// What the dashboard shows for a platform: "ok" lines would only add noise.
export function syncNotes(platform: SyncPlatform): string[] {
	const notes = platform.findings
		.filter((finding) => finding.status !== 'ok' && finding.status !== 'skipped')
		.map((finding) => finding.message);
	if (platform.omitted > 0) notes.push(`${platform.omitted} more lines are only in the run log.`);
	return notes;
}

const SUPPORTED_SCHEMA = 1;
const MAX_PLATFORMS = 50;
// The sync keeps its report under MAX_REPORT_BYTES (sync_profiles_lib/report.py)
// by leaving out its mildest findings; a test holds that below this limit.
export const MAX_REPORT_BODY_BYTES = 512 * 1024;
// One finding per Hugging Face repo, so roomy: the body limit is the bound.
const MAX_FINDINGS = 5000;
const MAX_MESSAGE = 2000;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
	return typeof value === 'string' && (values as readonly string[]).includes(value);
}

function parseRunUrl(raw: unknown): Result<string | null> {
	if (raw === null || raw === undefined) return ok(null);
	if (typeof raw !== 'string') return fail('run_url must be a string or null');
	try {
		const url = new URL(raw);
		if (url.protocol === 'https:' && url.hostname === 'github.com') return ok(url.href);
	} catch {
		// fall through to the error below
	}
	return fail('run_url must be a github.com https link');
}

export function parseSyncReport(raw: unknown): Result<SyncReport> {
	if (!isRecord(raw)) return fail('report must be an object');
	if (raw.schema !== SUPPORTED_SCHEMA) return fail(`unsupported report schema: ${String(raw.schema)}`);
	if (typeof raw.generated_at !== 'string' || Number.isNaN(Date.parse(raw.generated_at))) {
		return fail('generated_at must be an ISO timestamp');
	}
	if (!isOneOf(OVERALL_STATUSES, raw.overall)) return fail('overall is not a known status');
	if (typeof raw.applied !== 'boolean') return fail('applied must be a boolean');
	const runUrl = parseRunUrl(raw.run_url);
	if (!runUrl.ok) return runUrl;
	if (!Array.isArray(raw.platforms) || raw.platforms.length > MAX_PLATFORMS) {
		return fail('platforms must be a short list');
	}

	const platforms: SyncPlatform[] = [];
	for (const platform of raw.platforms as unknown[]) {
		if (!isRecord(platform) || typeof platform.id !== 'string' || !/^[a-z0-9.-]{1,64}$/.test(platform.id)) {
			return fail('platform id is missing or malformed');
		}
		if (!isOneOf(FINDING_STATUSES, platform.status)) {
			return fail(`platform ${platform.id} has an unknown status`);
		}
		if (!Array.isArray(platform.findings) || platform.findings.length > MAX_FINDINGS) {
			return fail(`platform ${platform.id} has too many findings`);
		}
		const findings: SyncFinding[] = [];
		for (const finding of platform.findings as unknown[]) {
			if (
				!isRecord(finding) ||
				!isOneOf(FINDING_STATUSES, finding.status) ||
				typeof finding.message !== 'string'
			) {
				return fail(`platform ${platform.id} has a malformed finding`);
			}
			findings.push({ status: finding.status, message: finding.message.slice(0, MAX_MESSAGE) });
		}
		const omitted = platform.omitted === undefined ? 0 : platform.omitted;
		if (typeof omitted !== 'number' || !Number.isInteger(omitted) || omitted < 0) {
			return fail(`platform ${platform.id} has a malformed omitted count`);
		}
		platforms.push({ id: platform.id, status: platform.status, findings, omitted });
	}

	return ok({
		generatedAt: new Date(raw.generated_at).toISOString(),
		overall: raw.overall,
		applied: raw.applied,
		runUrl: runUrl.value,
		platforms
	});
}
