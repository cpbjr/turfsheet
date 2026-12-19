/**
 * The runtime course config file, parsed and checked.
 *
 * One build serves every course: the deploy drops a `course-config.json`
 * beside `index.html` holding that course's Supabase URL and publishable key.
 * The parser is pure and browser-free so the contract can be tested under node,
 * and so a bad file fails with a message that names the file and the field
 * instead of a blank screen.
 */

/** The two values the app needs, and nothing else. */
export interface CourseConfig {
  supabaseUrl: string;
  supabasePublishableKey: string;
}

const FILE = 'course-config.json';

function isHttpUrl(value: string): boolean {
  return /^https?:\/\/\S+$/i.test(value);
}

/**
 * Parse the already-decoded JSON body of `course-config.json`.
 *
 * Extra fields are ignored rather than copied, so a stray key can never leak
 * into the client. Anything that is not exactly right throws an Error whose
 * message names `course-config.json` and the offending field.
 */
export function parseCourseConfig(input: unknown): CourseConfig {
  if (input === null || input === undefined) {
    throw new Error(`${FILE} is missing or empty. Put it beside index.html with supabaseUrl and supabasePublishableKey.`);
  }

  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new Error(`${FILE} must be a JSON object with supabaseUrl and supabasePublishableKey.`);
  }

  const raw = input as Record<string, unknown>;

  const url = raw.supabaseUrl;
  if (typeof url !== 'string' || !isHttpUrl(url.trim())) {
    throw new Error(`${FILE}: supabaseUrl is missing or malformed. It must be a string starting with http:// or https://.`);
  }

  const key = raw.supabasePublishableKey;
  if (typeof key !== 'string' || key.trim() === '') {
    throw new Error(`${FILE}: supabasePublishableKey is missing or empty. It must be a non-empty string.`);
  }

  return {
    supabaseUrl: url.trim(),
    supabasePublishableKey: key.trim(),
  };
}
