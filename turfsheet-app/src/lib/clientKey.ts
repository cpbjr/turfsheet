/**
 * A client-only key for a row the screen keeps in a list.
 *
 * ProductLineDraft.key is a React key and nothing else: toProductRow drops it,
 * so it is never sent to the database. It has to be unique, and it is not worth
 * a crash.
 *
 * crypto.randomUUID() exists only in a secure context. Opened over plain http
 * on a LAN address -- the demo URL http://10.0.1.77:5179 is exactly that --
 * globalThis.crypto has no randomUUID, and pressing Record This Application
 * emptied the page with "TypeError: crypto.randomUUID is not a function".
 * The fallback below is unique enough for a list key: a timestamp, a counter
 * that never repeats inside one page, and random base36 noise.
 *
 * Nothing here imports anything at runtime, so the .mjs test loads this file
 * directly.
 */

export interface KeyCrypto {
    randomUUID?: () => string;
}

/** Bumped on every fallback key, so two keys in the same millisecond differ. */
let fallbackCounter = 0;

export function newKey(
    cryptoObj: { randomUUID?: () => string } = globalThis.crypto as { randomUUID?: () => string }
): string {
    // Called as a method, never as a bare function: the real crypto.randomUUID
    // throws an illegal invocation when it loses its `this`.
    if (typeof cryptoObj.randomUUID === 'function') {
        return cryptoObj.randomUUID();
    }
    fallbackCounter += 1;
    const stamp = Date.now().toString(36);
    const count = fallbackCounter.toString(36);
    const noise = Math.random().toString(36).slice(2, 10);
    return `row-${stamp}-${count}-${noise}`;
}
