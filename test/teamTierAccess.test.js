const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret';
const { requirePermission, requireTier } = require('../src/middleware/auth');

const checkTier = (tier) => {
  let statusCode = null;
  let responseBody = null;
  let passed = false;
  const response = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(body) {
      responseBody = body;
      return this;
    }
  };

  requireTier('tier2_owner', 'tier3_member')(
    { user: { tier } },
    response,
    () => { passed = true; }
  );
  return { statusCode, responseBody, passed };
};

test('all tiers can pass the read-only directory guard', () => {
  const checkDirectoryTier = (tier) => {
    let passed = false;
    requireTier('tier1_admin', 'tier2_owner', 'tier3_member')(
      { user: { tier } },
      {},
      () => { passed = true; }
    );
    return passed;
  };

  assert.equal(checkDirectoryTier('tier1_admin'), true);
  assert.equal(checkDirectoryTier('tier2_owner'), true);
  assert.equal(checkDirectoryTier('tier3_member'), true);
});

test('only workspace tiers can read workspace team data', () => {
  const adminResult = checkTier('tier1_admin');
  assert.equal(adminResult.statusCode, 403);
  assert.equal(adminResult.passed, false);
  assert.match(adminResult.responseBody.error, /tier "tier1_admin"/);
  assert.equal(checkTier('tier2_owner').passed, true);
  assert.equal(checkTier('tier3_member').passed, true);
});

test('only Tier 2 owners can pass the team mutation guard', () => {
  const checkOwnerOnly = (tier) => {
    let passed = false;
    requireTier('tier2_owner')({ user: { tier } }, {
      status: () => ({ json: () => {} })
    }, () => { passed = true; });
    return passed;
  };

  assert.equal(checkOwnerOnly('tier1_admin'), false);
  assert.equal(checkOwnerOnly('tier3_member'), false);
  assert.equal(checkOwnerOnly('tier2_owner'), true);
});

test('stop and restart permissions are evaluated independently for members', () => {
  const checkPermission = (permissionKey, permissions) => {
    let passed = false;
    requirePermission(permissionKey)(
      { user: { tier: 'tier3_member', permissions } },
      {
        status: () => ({ json: () => {} })
      },
      () => { passed = true; }
    );
    return passed;
  };

  assert.equal(checkPermission('canStopNetwork', {
    canStopNetwork: true,
    canRestartNetwork: false
  }), true);
  assert.equal(checkPermission('canRestartNetwork', {
    canStopNetwork: true,
    canRestartNetwork: false
  }), false);
});
