const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const express = require('express');
const { Wallet } = require('ethers');
const { SiweMessage } = require('siwe');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'security-auth-test-secret';
const User = require('../src/models/User');
const web3AuthRoutes = require('../src/routes/auth/web3AuthRoutes');
const web2AuthRoutes = require('../src/routes/auth/web2AuthRoutes');

async function withServer(router, callback) {
  const app = express();
  app.use(express.json());
  app.use('/auth', router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    await callback(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function signedChallenge(wallet, nonce, origin) {
  const parsedOrigin = new URL(origin);
  const message = new SiweMessage({
    domain: parsedOrigin.host,
    address: wallet.address,
    statement: 'Sign in to ChainForger dashboard',
    uri: parsedOrigin.origin,
    version: '1',
    chainId: 1,
    nonce,
    issuedAt: new Date().toISOString()
  }).prepareMessage();
  return wallet.signMessage(message).then((signature) => ({ message, signature }));
}

test('SIWE enforces domain, URI, nonce expiry, and one-time replay', async (t) => {
  const wallet = Wallet.createRandom();
  const normalizedAddress = wallet.address.toLowerCase();
  const origin = 'http://chainforger.test:5173';
  const user = {
    _id: 'wallet-user',
    email: 'wallet@chainforger.eth',
    companyName: 'Wallet Workspace',
    walletAddress: normalizedAddress,
    role: 'developer',
    tier: 'tier2_owner',
    workspaceType: 'company',
    membershipStatus: 'active',
    permissions: { canCreateNetwork: true, canDeleteNetwork: true },
    nonce: 'old',
    nonceExpiresAt: new Date(Date.now() - 1000),
    generateNonce() {
      this.nonce = crypto.randomBytes(16).toString('hex');
      this.nonceExpiresAt = new Date(Date.now() + 5 * 60 * 1000);
      return this.nonce;
    },
    save: async function () {}
  };
  const originalFindOne = User.findOne;
  User.findOne = async ({ walletAddress }) => walletAddress === normalizedAddress ? user : null;
  t.after(() => { User.findOne = originalFindOne; });

  await withServer(web3AuthRoutes, async (base) => {
    const nonceResponse = await fetch(`${base}/auth/nonce?address=${wallet.address}`);
    assert.equal(nonceResponse.status, 200);
    const { nonce } = await nonceResponse.json();
    const signed = await signedChallenge(wallet, nonce, origin);

    const wrongOrigin = await fetch(`${base}/auth/web3-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://attacker.test:5173' },
      body: JSON.stringify({ address: wallet.address, ...signed })
    });
    assert.equal(wrongOrigin.status, 401);

    const login = await fetch(`${base}/auth/web3-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ address: wallet.address, ...signed })
    });
    assert.equal(login.status, 200);
    assert.ok((await login.json()).token);

    const replay = await fetch(`${base}/auth/web3-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ address: wallet.address, ...signed })
    });
    assert.equal(replay.status, 401);
  });
});

test('email invitation activation requires the one-time code and never restores revoked accounts', async (t) => {
  const originalFindOne = User.findOne;
  const activationCode = 'CFG-INV-ABC123';
  let user = {
    _id: 'invited-user',
    email: 'invited@example.test',
    companyName: 'Safe Workspace',
    role: 'developer',
    tier: 'tier3_member',
    workspaceType: 'company',
    membershipStatus: 'invited',
    permissions: {},
    password: 'old',
    inviteTokenHash: crypto.createHash('sha256').update(activationCode).digest('hex'),
    inviteExpiresAt: new Date(Date.now() + 60000),
    save: async function () {}
  };
  User.findOne = () => ({
    select: async () => user
  });
  t.after(() => { User.findOne = originalFindOne; });

  await withServer(web2AuthRoutes, async (base) => {
    const request = (inviteCode, extra = {}) => fetch(`${base}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: user.email,
        password: 'new-password',
        companyName: user.companyName,
        inviteCode,
        ...extra
      })
    });

    assert.equal((await request('wrong-code')).status, 403);
    assert.equal(user.membershipStatus, 'invited');
    assert.equal((await request(activationCode)).status, 200);
    assert.equal(user.membershipStatus, 'active');
    assert.equal(user.inviteTokenHash, undefined);

    user = {
      ...user,
      membershipStatus: 'revoked',
      inviteTokenHash: crypto.createHash('sha256').update(activationCode).digest('hex')
    };
    assert.equal((await request(activationCode)).status, 403);
    assert.equal(user.membershipStatus, 'revoked');
  });
});
