/**
 * Contract tests for the REI notice sign builder.
 * Run: node src/lib/reiNoticePrint.test.mjs
 *
 * Imports the REAL reiNoticePrint.ts (node 22 strips the TypeScript types).
 * reiNoticePrint.ts takes a plain input object, so this test needs no mocking
 * of the clock, the course, or the staff list.
 */

import assert from 'node:assert/strict';
import { buildReiNoticeHtml } from './reiNoticePrint.ts';

let passed = 0;
function ok(name) {
  passed += 1;
  console.log(`  ok ${passed} - ${name}`);
}

/** A complete input; tests override only what they exercise. */
function base(overrides = {}) {
  return {
    courseName: 'Banbury Golf Club',
    courseLocation: '123 Fairway Dr, Boise, ID 83701',
    area: 'Greens 1-9',
    sprayedLabel: 'Dec 5, 2026 at 08:00',
    clearLabel: 'Sun Dec 6, 8:00 AM MST',
    hours: 24,
    timeEstimated: false,
    products: [
      { name: 'Azoxystrobin 2SC', epaReg: '100-1234', reiHours: 24 },
      { name: 'Wet Agent', epaReg: '100-999', reiHours: 12 },
    ],
    appliedBy: 'Ann Operator',
    printedLabel: 'Dec 5, 2026, 11:00 AM',
    ...overrides,
  };
}

/** Plain text of the rendered data rows, split per <tr>. */
function tableRows(html) {
  return html
    .split('<tr>')
    .slice(1)
    .map((row) => row.split('</tr>')[0])
    .filter((row) => row.includes('<td'));
}

/* ------------------------------------------------ 1. the whole sign, top down */

{
  const html = buildReiNoticeHtml(base());

  for (const needle of [
    'RESTRICTED ENTRY',
    'DO NOT ENTER',
    'Greens 1-9',
    'Do not enter until',
    'Sun Dec 6, 8:00 AM MST',
    'Sprayed',
    'Dec 5, 2026 at 08:00',
    'Restricted-entry interval: 24 hours',
    'Banbury Golf Club',
    '123 Fairway Dr, Boise, ID 83701',
  ]) {
    assert.ok(html.includes(needle), `sign must contain ${JSON.stringify(needle)}`);
  }

  // Heading order: RESTRICTED ENTRY comes before DO NOT ENTER, and the clear
  // time is the most prominent thing after the area.
  assert.ok(
    html.indexOf('RESTRICTED ENTRY') < html.indexOf('DO NOT ENTER'),
    'RESTRICTED ENTRY is above DO NOT ENTER'
  );
  assert.ok(
    html.indexOf('DO NOT ENTER') < html.indexOf('Do not enter until'),
    'the do-not-enter-until line follows the heading'
  );
  ok('heading, DO NOT ENTER, area, labels, course and location all render in order');
}

/* ------------------------------------------------------ 2. per-product table */

{
  const html = buildReiNoticeHtml(
    base({
      products: [
        { name: 'Azoxystrobin 2SC', epaReg: '100-1234', reiHours: 24 },
        { name: 'Wet Agent', epaReg: null, reiHours: null },
      ],
    })
  );

  assert.ok(html.includes('Product'), 'table has a Product header');
  assert.ok(html.includes('EPA Reg #'), 'table has an EPA Reg # header');
  assert.ok(html.includes('REI'), 'table has an REI header');

  const rows = tableRows(html);
  assert.equal(rows.length, 2, 'one row per product');

  assert.ok(rows[0].includes('Azoxystrobin 2SC'), 'first product name in its row');
  assert.ok(rows[0].includes('100-1234'), 'first EPA number in its row');
  assert.ok(rows[0].includes('24 hours'), 'first product shows its own REI');

  assert.ok(rows[1].includes('Wet Agent'), 'second product name in its row');
  assert.ok(rows[1].includes('not recorded'), 'null REI reads not recorded');
  assert.ok(rows[1].includes('not recorded'), 'null EPA reg reads not recorded');
  assert.equal(
    (rows[1].match(/not recorded/g) ?? []).length,
    2,
    'a line missing both EPA and REI prints not recorded twice, never a made-up value'
  );
  ok('each product keeps its own EPA number and own REI, blanks read not recorded');
}

/* --------------------------------- 3. optional lines: location and applied by */

{
  const noLocation = buildReiNoticeHtml(
    base({ courseLocation: '', appliedBy: '' })
  );
  assert.ok(!noLocation.includes('123 Fairway Dr'), 'an empty location is omitted entirely');
  assert.ok(noLocation.includes('Banbury Golf Club'), 'the course name still prints');
  assert.ok(noLocation.includes('Applied by:'), 'the applied-by label still prints');
  assert.ok(
    noLocation.includes('class="blank-line"'),
    'no applied-by name leaves a blank underline to write on'
  );

  const noCourseName = buildReiNoticeHtml(base({ courseName: '' }));
  assert.ok(!noCourseName.includes('Banbury Golf Club'), 'an empty course name is omitted');

  const withLocation = buildReiNoticeHtml(base());
  assert.ok(withLocation.includes('123 Fairway Dr'), 'a real location prints');
  ok('empty location and empty applied-by leave no dangling text, blank line instead');
}

/* -------------------------------------------------------- 4. estimated time */

{
  const estimated = buildReiNoticeHtml(base({ timeEstimated: true }));
  assert.ok(
    estimated.includes('(spray time not recorded, estimated)'),
    'estimated spray time is disclosed on the sign'
  );

  const recorded = buildReiNoticeHtml(base({ timeEstimated: false }));
  assert.ok(
    !recorded.includes('spray time not recorded'),
    'a recorded spray time carries no estimate note'
  );
  ok('timeEstimated adds the note, false does not');
}

/* ------------------------------------------------------- 5. hostile strings */

{
  const hostile = '<script>alert(1)</script>';
  const html = buildReiNoticeHtml(
    base({
      area: hostile,
      courseName: hostile,
      appliedBy: hostile,
      products: [{ name: hostile, epaReg: '100-1234', reiHours: 4 }],
    })
  );

  assert.ok(!html.includes('<script>alert'), 'no raw hostile script tag survives');
  const escaped = '&lt;script&gt;alert(1)&lt;/script&gt;';
  assert.ok(html.includes(escaped), 'the hostile value is present but escaped');
  assert.equal(
    (html.match(/&lt;script&gt;alert\(1\)&lt;\/script&gt;/g) ?? []).length,
    4,
    'area, course name, applied by and product name are each escaped'
  );
  ok('script tags in area, product, course and applied-by are inert');
}

/* -------------------------------------------------- 6/7/8. page and wording */

{
  const html = buildReiNoticeHtml(base());
  const lower = html.toLowerCase();

  assert.ok(html.includes('size: letter portrait'), '@page is portrait letter');
  assert.ok(!lower.includes('compliant'), 'the sign never claims compliance');
  assert.ok(!lower.includes('compliance'), 'the sign never claims compliance');
  assert.ok(!lower.includes('satisfies'), 'the sign never claims to satisfy a rule');
  assert.ok(html.includes('This is not a WPS posting.'), 'the footer disclaims WPS posting');
  assert.ok(
    html.includes('Courtesy notice printed from TurfSheet.'),
    'the footer says what the sign is'
  );
  assert.ok(html.includes('window.print()'), 'the page prints itself on load');
  ok('portrait page, no compliance claims, explicit not-a-WPS-posting footer');

  for (const needle of ['<img', '<link', 'http://', 'https://', '@import']) {
    assert.ok(!lower.includes(needle), `no external resource: ${needle}`);
  }
  ok('no external images, stylesheets or font imports');
}

/* -------------------------------------------- 9. ten products stay readable */

{
  const products = Array.from({ length: 10 }, (_, i) => ({
    name: `Product ${i + 1} with a fairly long label 4L`,
    epaReg: `100-${1000 + i}`,
    reiHours: i === 9 ? null : 4 + i,
  }));
  const html = buildReiNoticeHtml(
    base({
      area: 'A'.repeat(120),
      products,
      hours: 13,
    })
  );

  assert.equal(tableRows(html).length, 10, 'ten product rows are emitted');
  for (const p of products) {
    assert.ok(html.includes(p.name), `ten-product sign still names ${p.name}`);
  }
  assert.ok(html.includes('A'.repeat(120)), 'a 120-character area still prints in full');
  ok('ten products and a long area name are all rendered from one input');
}

console.log(`\n${passed} reiNoticePrint tests passed`);
