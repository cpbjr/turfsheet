/**
 * The runtime course config file, parsed and checked.
 *
 * One build serves every course: the deploy drops a `course-config.json`
 * beside `index.html` holding that course's Supabase URL and publishable key.
 * The parser is pure and browser-free so the contract can be tested under node,
 * and so a bad file fails with a message that names the file and the field
 * instead of a blank screen.
 */

/**
 * Every page id the nav and the router know. A course config may name a subset
 * of these to show a narrow app; the ids here are the only ones it may name.
 */
export const KNOWN_PAGE_IDS = [
  'dashboard',
  'calendar',
  'staff',
  'jobs',
  'equipment',
  'pesticide',
  'irrigation',
  'maintenance',
  'projects',
  'maps',
  'pins',
  'docs',
  'training',
  'settings',
] as const;

export type KnownPageId = (typeof KNOWN_PAGE_IDS)[number];

/** The values the app needs, and nothing else. */
export interface CourseConfig {
  supabaseUrl: string;
  supabasePublishableKey: string;
  /**
   * The pages this deploy shows, in the order it wants them. Absent or empty
   * means the full nav: every page the app has.
   */
  pages?: string[];
}

const FILE = 'course-config.json';

function isHttpUrl(value: string): boolean {
  return /^https?:\/\/\S+$/i.test(value);
}

function isKnownPageId(value: unknown): value is KnownPageId {
  return (
    typeof value === 'string' && (KNOWN_PAGE_IDS as readonly string[]).includes(value)
  );
}

/**
 * Yes when a page id may be shown. A config with no allowlist (absent or empty)
 * shows everything, so the full app needs no `pages` key.
 */
export function pageAllowed(pages: string[] | undefined, id: string): boolean {
  if (!pages || pages.length === 0) return true;
  return pages.includes(id);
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

  const config: CourseConfig = {
    supabaseUrl: url.trim(),
    supabasePublishableKey: key.trim(),
  };

  const rawPages = raw.pages;

  // Absent means the full nav. An empty list means the same thing, so neither
  // puts a `pages` key on the result and both leave today's routes untouched.
  if (rawPages === undefined) return config;

  if (!Array.isArray(rawPages)) {
    throw new Error(
      `${FILE}: pages must be an array of page ids, or omitted for the full nav. Remove it or give it a list like ["staff", "pesticide"].`
    );
  }

  if (rawPages.length === 0) return config;

  const pages: string[] = [];
  rawPages.forEach((entry, index) => {
    if (!isKnownPageId(entry)) {
      throw new Error(
        `${FILE}: pages contains unknown page id ${JSON.stringify(entry)} at position ${index}. Use an id from: ${KNOWN_PAGE_IDS.join(', ')}.`
      );
    }
    pages.push(entry);
  });

  return { ...config, pages };
}
