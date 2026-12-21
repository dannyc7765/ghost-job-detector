const test = require('node:test');
const assert = require('node:assert/strict');

const data = {};
globalThis.chrome = {
  storage: {
    local: {
      async get(keys) {
        const wanted = keys == null ? Object.keys(data) : [].concat(keys);
        return structuredClone(Object.fromEntries(wanted.filter((k) => k in data).map((k) => [k, data[k]])));
      },
      async set(items) { Object.assign(data, structuredClone(items)); },
    },
  },
};
require('../src/store.js');
const Store = globalThis.GJDStore;

test('saveSighting keeps an "I applied" click made while the job was being scored', async () => {
  await Store.saveJob({ key: 'linkedin:1', status: 'seen', appliedAt: null });
  const beingScored = await Store.getJob('linkedin:1');
  await Store.updateJob('linkedin:1', { status: 'applied', appliedAt: 123 });

  const saved = await Store.saveSighting({ ...beingScored, score: 40 });
  assert.equal(saved.status, 'applied');
  assert.deepEqual(await Store.getJob('linkedin:1'), { key: 'linkedin:1', status: 'applied', appliedAt: 123, score: 40 });
});
