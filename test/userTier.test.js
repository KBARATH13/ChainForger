const test = require('node:test');
const assert = require('node:assert/strict');
const getUserTier = require('../src/utils/userTier');

test('admin role takes precedence over a stale owner tier', () => {
  assert.equal(getUserTier({ role: 'admin', tier: 'tier2_owner' }), 'tier1_admin');
});

test('non-admin users retain their assigned tier', () => {
  assert.equal(getUserTier({ role: 'developer', tier: 'tier2_owner' }), 'tier2_owner');
  assert.equal(getUserTier({ role: 'developer', tier: 'tier3_member' }), 'tier3_member');
});
