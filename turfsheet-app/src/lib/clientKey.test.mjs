/**
 * The client-only row key.
 * Run: node src/lib/clientKey.test.mjs
 *
 * The demo is served over plain http on a LAN address, and that is an insecure
 * context: crypto.randomUUID does not exist there. Pressing Record This
 * Application on that URL used to empty the page with a TypeError from
 * blankProductLine. These tests pin the fallback and the happy path.
 */

import assert from 'node:assert/strict';
import { newKey } from './clientKey.ts';

// ---------------------------------------------------------------------------
// 1. The insecure-context case: no randomUUID on the crypto object
// ---------------------------------------------------------------------------

{
    const first = newKey({});
    assert.equal(typeof first, 'string', 'newKey({}) returns a string');
    assert.ok(first.length > 0, 'newKey({}) returns a non-empty string');

    const second = newKey({});
    assert.notEqual(first, second, 'two fallback keys differ');

    // A crypto object whose randomUUID is present but not a function is the
    // same defect in another shape: it must not be called.
    const notAFunction = newKey({ randomUUID: undefined });
    assert.equal(typeof notAFunction, 'string');
    assert.ok(notAFunction.length > 0);
}

// ---------------------------------------------------------------------------
// 2. The secure-context case: randomUUID is used when it is a function
// ---------------------------------------------------------------------------

{
    assert.equal(newKey({ randomUUID: () => 'fixed-id' }), 'fixed-id');
}

console.log('clientKey: all assertions passed');
