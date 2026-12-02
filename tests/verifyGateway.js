const fs = require('node:fs');
const path = require('node:path');
const { ethers } = require('ethers');

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set.`);
  return value;
}

function credential(prefix) {
  const token = process.env[`${prefix}_JWT`];
  const apiKey = process.env[`${prefix}_API_KEY`];
  if (Boolean(token) === Boolean(apiKey)) {
    throw new Error(`Set exactly one of ${prefix}_JWT or ${prefix}_API_KEY.`);
  }
  return token ? { Authorization: `Bearer ${token}` } : { 'x-api-key': apiKey };
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
    signal: AbortSignal.timeout(120000)
  });
  const body = await response.text();
  let data;
  try {
    data = body ? JSON.parse(body) : null;
  } catch {
    throw new Error(`Server returned invalid JSON (HTTP ${response.status}).`);
  }
  if (!response.ok) {
    throw new Error(`Request failed (HTTP ${response.status}): ${data?.error?.message || data?.error || 'unknown error'}`);
  }
  return data;
}

async function rpc(url, headers, method, params = []) {
  const result = await requestJson(url, {
    method: 'POST', headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  });
  if (result?.error) throw new Error(`RPC ${method} failed: ${result.error.message}`);
  return result.result;
}

async function expectWriteForbidden(url, headers, label) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_sendRawTransaction', params: ['0x00'] }),
    signal: AbortSignal.timeout(10000)
  });
  if (response.status !== 403) throw new Error(`${label} write returned HTTP ${response.status}; expected 403.`);
}

function createProvider(url, headers) {
  const request = new ethers.FetchRequest(url);
  for (const [name, value] of Object.entries(headers)) request.setHeader(name, value);
  return new ethers.JsonRpcProvider(request, undefined, { batchMaxCount: 1 });
}

async function waitForRecord(stateUrl, headers, transactionHash, contractAddress) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const data = await requestJson(`${stateUrl}?limit=500`, { headers });
    const record = data.records.find((entry) =>
      entry.transactionHash.toLowerCase() === transactionHash.toLowerCase() &&
      entry.contractAddress.toLowerCase() === contractAddress.toLowerCase() &&
      entry.key === 'prototype_key' && entry.value === 'hello_chainforger'
    );
    if (record && record.workspaceOwnerId) return record;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error('The on-chain event was not indexed in MongoDB within 60 seconds.');
}

async function main() {
  const networkId = required('CF_NETWORK_ID');
  const gatewayUrl = new URL(required('CF_GATEWAY_URL'));
  if (!['http:', 'https:'].includes(gatewayUrl.protocol) || gatewayUrl.username || gatewayUrl.password) {
    throw new Error('CF_GATEWAY_URL must be an HTTP(S) URL without embedded credentials.');
  }
  if (gatewayUrl.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(gatewayUrl.hostname)) {
    console.warn('Warning: HTTP sends credentials unencrypted. Use HTTPS for remote gateways.');
  }
  const ownerHeaders = { Authorization: `Bearer ${required('CF_OWNER_JWT')}` };
  const developerHeaders = credential('CF_DEVELOPER');
  const auditorHeaders = credential('CF_AUDITOR');
  const revokedHeaders = credential('CF_REVOKED');
  const signerKey = required('CF_SIGNER_PRIVATE_KEY');
  const apiUrl = `${gatewayUrl.origin}/api/networks/${encodeURIComponent(networkId)}`;
  const info = await requestJson(apiUrl, { headers: ownerHeaders });
  if (info.network?.networkId !== networkId || info.network?.status !== 'running') {
    throw new Error('The selected network is not running.');
  }
  if (new URL(info.network.gatewayUrl).pathname !== gatewayUrl.pathname) {
    throw new Error('CF_GATEWAY_URL does not match the selected network.');
  }

  const chainId = await rpc(gatewayUrl.href, ownerHeaders, 'eth_chainId');
  const blockNumber = await rpc(gatewayUrl.href, ownerHeaders, 'eth_blockNumber');
  if (!/^0x[0-9a-f]+$/i.test(chainId) || !/^0x[0-9a-f]+$/i.test(blockNumber)) {
    throw new Error('Gateway did not return valid hexadecimal chain information.');
  }
  console.log('PASS: owner gateway reachability');

  const artifactPath = path.resolve(__dirname, '../../contracts/out/AppStorage.sol/AppStorage.json');
  if (!fs.existsSync(artifactPath)) {
    throw new Error('AppStorage build artifact is missing. Build contracts on the ChainForger server first.');
  }
  const artifact = JSON.parse(fs.readFileSync(artifactPath, 'utf8'));
  let provider = createProvider(gatewayUrl.href, developerHeaders);
  try {
    const wallet = new ethers.Wallet(signerKey, provider);
    const contract = await new ethers.ContractFactory(artifact.abi, artifact.bytecode.object, wallet).deploy();
    await contract.waitForDeployment();
    const address = await contract.getAddress();
    const transaction = await contract.setValue('prototype_key', 'hello_chainforger');
    await transaction.wait();
    if (await contract.getValue('prototype_key') !== 'hello_chainforger') {
      throw new Error('On-chain storage value did not match.');
    }
    console.log('PASS: Tier 3 developer deployed, wrote and read AppStorage');

    await expectWriteForbidden(gatewayUrl.href, auditorHeaders, 'Auditor');
    await expectWriteForbidden(gatewayUrl.href, revokedHeaders, 'Revoked member');
    console.log('PASS: auditor and revoked member writes rejected');

    const stateUrl = `${apiUrl}/state`;
    const record = await waitForRecord(stateUrl, ownerHeaders, transaction.hash, address);
    console.log('PASS: on-chain event mirrored in MongoDB');

    await requestJson(`${apiUrl}/restart`, { method: 'POST', headers: ownerHeaders });
    provider.destroy();
    provider = createProvider(gatewayUrl.href, developerHeaders);
    const restored = new ethers.Contract(address, artifact.abi, provider);
    if (await restored.getValue('prototype_key') !== 'hello_chainforger') {
      throw new Error('Stored value was not preserved after network restart.');
    }
    const restoredRecord = await waitForRecord(stateUrl, ownerHeaders, transaction.hash, address);
    if (String(restoredRecord.workspaceOwnerId) !== String(record.workspaceOwnerId)) {
      throw new Error('Workspace ownership changed after restart.');
    }
    console.log('PASS: on-chain and MongoDB state survived network restart');
  } finally {
    provider.destroy();
  }
}

main().catch((err) => {
  console.error(`Gateway verification failed: ${err.shortMessage || err.message}`);
  process.exitCode = 1;
});
