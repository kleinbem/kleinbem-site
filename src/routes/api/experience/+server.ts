import type { RequestHandler } from './$types';
import {
	certifications,
	education,
	experience,
	languages,
	skills
} from '#lib/data/experience.js';

export const prerender = false;

const CORS_HEADERS = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'GET, OPTIONS',
	'Cache-Control': 'public, max-age=3600'
};

export const GET: RequestHandler = async () =>
	Response.json(
		{ experience, skills, education, certifications, languages },
		{ headers: CORS_HEADERS }
	);

export const OPTIONS: RequestHandler = async () => new Response(null, { headers: CORS_HEADERS });
