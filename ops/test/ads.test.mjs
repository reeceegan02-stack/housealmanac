// Negatives tool (action #98): a term already queued or already in the campaign is reported, never a silent "Queued: none".
import assert from 'node:assert/strict';
import { queueNegatives, negativesReply } from '../src/ads.js';

const kv = new Map();
const env = { DB: { prepare: (sql) => ({ bind: (...a) => ({
  first: async () => (/SELECT v FROM kv/.test(sql) && kv.has(a[0]) ? { v: kv.get(a[0]) } : null),
  run: async () => { if (/INSERT INTO kv/.test(sql)) kv.set(a[0], a[1]); return {}; },
}) }) } };
kv.set('ads_report', JSON.stringify({ negatives: [{ campaign: '1', text: 'house was built', match: 'PHRASE' }] }));

const first = await queueNegatives(env, [{ text: 'Who lived in my house', match: 'phrase' }, { text: 'house was built', match: 'PHRASE' }], 'test');
assert.deepEqual(first.queued, ['phrase "who lived in my house"']);
assert.match(first.already.join(), /house was built.*already in the campaign/);
const again = await queueNegatives(env, [{ text: 'who lived in my house', match: 'PHRASE' }], 'retry');
assert.deepEqual(again.queued, []);
const msg = negativesReply(again);
assert.match(msg, /Queued: none new\. Already on the list \(nothing to do\): phrase "who lived in my house" \(already queued/);
assert.match(negativesReply(await queueNegatives(env, [{ text: 'x'.repeat(70), match: 'BROAD' }], 't')), /Rejected: .*1-6 plain words/);
console.log(msg);
console.log('negatives tool ok');
