const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const { Wallet } = require('ethers');
const { SiweMessage } = require('siwe');

process.env.JWT_SECRET = 'wallet-link-test-secret';
const User = require('../src/models/User');
const userRoutes = require('../src/routes/userRoutes');

function userQuery(user) {
  return {
    select: async () => user,
    then: (resolve, reject) => Promise.resolve(user).then(resolve, reject)
  };
}

async function withServer(callback) {
  const app = express();
  app.use(express.json());
  app.use('/users', userRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    await callback(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('wallet linking requires a valid authenticated SIWE proof', async (t) => {
  const wallet = Wallet.createRandom();
  const user = {
    _id: 'user-1',
    id: 'user-1',
    email: 'owner@example.com',
    companyName: 'Example Workspace',
    role: 'developer',
    tier: 'tier2_owner',
    workspaceType: 'company',
    workspaceOwnerId: null,
    membershipStatus: 'active',
    permissions: {
      canCreateNetwork: true,
      canDeleteNetwork: true,
      canRestartNetwork: true,
      canViewLogs: true
    },
    walletAddress: null,
    nonce: 'old',
    nonceExpiresAt: new Date(0),
    generateNonce() {
      this.nonce = crypto.randomBytes(16).toString('hex');
      this.nonceExpiresAt = new Date(Date.now() + 5 * 60 * 1000);
      return this.nonce;
    },
    save: async function () {}
  };
  const originalFindById = User.findById;
  const originalFindOne = User.findOne;
  let conflictingWallet = false;
  User.findById = () => userQuery(user);
  User.findOne = ({ walletAddress }) => userQuery(
    conflictingWallet && walletAddress === wallet.address.toLowerCase()
      ? { _id: 'another-user' }
      : null
  );
  t.after(() => {
    User.findById = originalFindById;
    User.findOne = originalFindOne;
  });

  const token = jwt.sign({
    id: user.id,
    role: user.role,
    companyName: user.companyName
  }, process.env.JWT_SECRET);
  const origin = 'http://chainforger.test:5173';

  await withServer(async (base) => {
    const unsigned = await fetch(`${base}/users/link-wallet`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ walletAddress: wallet.address })
    });
    assert.equal(unsigned.status, 400);

    conflictingWallet = true;
    const unavailableResponse = await fetch(`${base}/users/link-wallet/nonce`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ walletAddress: wallet.address })
    });
    assert.equal(unavailableResponse.status, 409);
    assert.match((await unavailableResponse.json()).error, /another user account/);
    conflictingWallet = false;

    const nonceResponse = await fetch(`${base}/users/link-wallet/nonce`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ walletAddress: wallet.address })
    });
    assert.equal(nonceResponse.status, 200);
    const { nonce } = await nonceResponse.json();
    const parsedOrigin = new URL(origin);
    const message = new SiweMessage({
      domain: parsedOrigin.host,
      address: wallet.address,
      statement: 'Link this wallet to your ChainForger account',
      uri: parsedOrigin.origin,
      version: '1',
      chainId: 1,
      nonce,
      issuedAt: new Date().toISOString()
    }).prepareMessage();
    const signature = await wallet.signMessage(message);

    const linked = await fetch(`${base}/users/link-wallet`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Origin: origin
      },
      body: JSON.stringify({
        walletAddress: wallet.address,
        message,
        signature
      })
    });
    assert.equal(linked.status, 200);
    assert.equal(user.walletAddress, wallet.address.toLowerCase());
    assert.equal((await linked.json()).walletAddress, wallet.address.toLowerCase());

    const replay = await fetch(`${base}/users/link-wallet`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Origin: origin
      },
      body: JSON.stringify({
        walletAddress: wallet.address,
        message,
        signature
      })
    });
    assert.equal(replay.status, 401);
  });
});
