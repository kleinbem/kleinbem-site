// A backstop that keeps private contact data out of the database, not a
// guarantee: it knows the shapes of phone numbers, not anybody's number.
// Where a shape is also common in technical text (dates, versions, ids in
// links, sizes), the text wins.

const LINK = /https?:\/\/\S+/g;
const ISO_DATE = /(?<!\d)(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?!\d)/g;
const YEAR_RANGE = /(?<!\d)(?:19|20)\d{2} ?[-/] ?(?:19|20)\d{2}(?!\d)/g;

// Not right after a word, ".", "+" or "-": that is a version, an id or a query string.
const START = String.raw`(?<![\w.+-])`;
const END = String.raw`(?![ .\-/]?\d)`;
const GROUPS = String.raw`(?:[ .\-/()]{1,2}\d{1,12}){0,8}`;

// +353 87 123 4567, +353 (0)87 1234567, +353871234567
const PLUS = new RegExp(String.raw`${START}\+\(?[1-9]\d{0,14}\)?${GROUPS}${END}`, 'g');
// 00353 87 1234567
const DOUBLE_ZERO = new RegExp(String.raw`${START}00 ?[1-9]\d{0,14}${GROUPS}${END}`, 'g');
// 087 123 4567, (01) 234 5678, 089/1234567
const TRUNK = new RegExp(String.raw`${START}\(?(0[1-9]\d{0,3})\)?(?:[ .\-/]\d{2,8}){1,4}${END}`, 'g');
// 0871234567
const TRUNK_PLAIN = new RegExp(String.raw`${START}0[1-9]\d{8,9}(?!\d)`);
// (555) 123-4567, 555-123-4567: the last separator is never a space, so a
// run of sizes such as "256 512 1024" is left alone.
const NORTH_AMERICA = new RegExp(
	String.raw`${START}(?:1[ .-])?\(?[2-9]\d{2}\)?[ .-]\d{3}[.-]\d{4}${END}`
);

function digits(text: string): number {
	return text.replace(/\D/g, '').length;
}

function hasPlusNumber(text: string): boolean {
	return [...text.matchAll(PLUS)].some(([match]) => {
		const count = digits(match);
		return count >= 9 && count <= 15;
	});
}

function hasNumber(text: string): boolean {
	if (hasPlusNumber(text) || TRUNK_PLAIN.test(text) || NORTH_AMERICA.test(text)) return true;
	for (const [match] of text.matchAll(DOUBLE_ZERO)) {
		const count = digits(match) - 2;
		if (count >= 9 && count <= 15) return true;
	}
	for (const [match, trunk = ''] of text.matchAll(TRUNK)) {
		const count = digits(match);
		// Nine digits is a number only with a two-digit area code: 01 234 5678.
		if (count === 10 || count === 11 || (count === 9 && trunk.length === 2)) return true;
	}
	return false;
}

// Typography that would hide a separator, and dates that would read as digits groups.
function plain(text: string): string {
	return text
		.replace(/[\u2010-\u2015\u2212]/g, '-')
		.replace(/[\u00a0\u2007\u2009\u202f]/g, ' ')
		.replace(ISO_DATE, ' ')
		.replace(YEAR_RANGE, ' ');
}

// Links are checked for the international form only: their paths are full
// of ids and file names that read like local numbers.
export function looksLikePhoneNumber(fields: readonly string[]): boolean {
	return fields.some((field) => {
		const text = plain(field);
		const links = text.match(LINK) ?? [];
		return hasNumber(text.replace(LINK, ' ')) || links.some(hasPlusNumber);
	});
}
