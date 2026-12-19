import { createClient } from '@supabase/supabase-js';
import type { CourseConfig } from './courseConfig';

/**
 * The Supabase client, created once at startup from course-config.json.
 *
 * Nothing here reads a build-time env var and nothing connects at import time:
 * the config file is fetched in main.tsx before the app mounts, so one build
 * can serve any course by swapping the file beside index.html.
 */

/** The client, typed from the factory so the turfsheet schema choice is kept. */
function createTurfSheetClient(config: CourseConfig) {
  return createClient(config.supabaseUrl, config.supabasePublishableKey, {
    db: {
      schema: 'turfsheet',
    },
  });
}

type TurfSheetClient = ReturnType<typeof createTurfSheetClient>;

let client: TurfSheetClient | null = null;

/** Create the client from a validated config. Called once, before mount. */
export function initSupabase(config: CourseConfig): TurfSheetClient {
  client = createTurfSheetClient(config);
  return client;
}

/**
 * The live client.
 *
 * A proxy, so every module's `import { supabase }` binds to the one client that
 * `initSupabase` sets. Touching it before init throws a plain message rather
 * than a network call to `undefined`: no module may use `supabase` at import
 * time, and this makes that mistake obvious instead of silent.
 */
export const supabase = new Proxy({} as TurfSheetClient, {
  get(_target, property) {
    if (!client) {
      throw new Error(
        'Supabase is not initialised. course-config.json must load before the app mounts.'
      );
    }
    const value = Reflect.get(client, property) as unknown;
    return typeof value === 'function' ? value.bind(client) : value;
  },
});
