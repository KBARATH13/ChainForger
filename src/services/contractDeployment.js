const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { promisify } = require('util');
const { ethers } = require('ethers');

const execFileAsync = promisify(execFile);
const CONTRACTS_DIR = path.resolve(__dirname, '../../../contracts');

function resolveForgeExecutable() {
  const configuredPath = process.env.FORGE_PATH;
  if (configuredPath && fs.existsSync(configuredPath)) {
    return configuredPath;
  }

  const foundryBin = path.join(os.homedir(), '.foundry', 'bin');
  const candidates = [
    path.join(foundryBin, 'forge.exe'),
    path.join(foundryBin, 'forge')
  ];

  const executable = candidates.find((candidate) => fs.existsSync(candidate));
  return executable || 'forge';
}

function parseContractAddresses(output) {
  const addresses = {};
  const patterns = {
    baseRBAC: /BaseRBAC deployed at:\s*(0x[a-fA-F0-9]{40})/g,
    auditVault: /AuditVault deployed at:\s*(0x[a-fA-F0-9]{40})/g,
    customToken: /CustomToken deployed at:\s*(0x[a-fA-F0-9]{40})/g,
    chainForgerNFT: /ChainForgerNFT deployed at:\s*(0x[a-fA-F0-9]{40})/g
  };

  for (const [key, pattern] of Object.entries(patterns)) {
    const matches = [...output.matchAll(pattern)];
    if (matches.length > 0) {
      addresses[key] = matches[matches.length - 1][1];
    }
  }

  return addresses;
}

function createDeploymentEnvironment(networkRecord) {
  const token = networkRecord.tokenSettings || {};
  const nft = networkRecord.nftSettings || {};

  return {
    TOKEN_ENABLED: String(token.enabled !== false),
    TOKEN_NAME: String(token.name || 'ChainForger Token'),
    TOKEN_SYMBOL: String(token.symbol || 'CFG'),
    TOKEN_DECIMALS: String(token.decimals ?? 18),
    TOKEN_INITIAL_SUPPLY: String(token.initialSupply ?? 1_000_000),
    NFT_ENABLED: String(nft.enabled === true),
    NFT_NAME: String(nft.name || 'ChainForger NFT'),
    NFT_SYMBOL: String(nft.symbol || 'CFNFT'),
    NFT_POLICY: String(nft.policy || 'STRICT_UNIQUE'),
    NFT_MAX_SUPPLY: String(nft.maxSupply ?? 0)
  };
}

async function deployContracts(networkRecord) {
  const rpcUrl = new URL(networkRecord.directRpcUrl);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(rpcUrl.hostname)) {
    throw new Error('Contracts can only be deployed to the network’s local Anvil RPC endpoint.');
  }

  let result;
  try {
    result = await execFileAsync(
      resolveForgeExecutable(),
      ['script', 'script/Deploy.s.sol:DeployScript', '--rpc-url', networkRecord.directRpcUrl, '--broadcast'],
      {
        cwd: CONTRACTS_DIR,
        env: { ...process.env, ...createDeploymentEnvironment(networkRecord) },
        windowsHide: true,
        timeout: 120000,
        maxBuffer: 10 * 1024 * 1024
      }
    );
  } catch (error) {
    const output = [error.stdout, error.stderr].filter(Boolean).join('\n').trim();
    const detail = output || error.message;
    throw new Error(`Foundry contract deployment failed for "${networkRecord.networkId}": ${detail}`, { cause: error });
  }

  const output = [result.stdout, result.stderr].filter(Boolean).join('\n');
  const addresses = parseContractAddresses(output);
  const required = ['baseRBAC', 'auditVault'];
  const tokenEnabled = networkRecord.tokenSettings?.enabled !== false;
  const nftEnabled = networkRecord.nftSettings?.enabled === true;
  if (tokenEnabled) required.push('customToken');
  if (nftEnabled) required.push('chainForgerNFT');

  const missing = required.filter((key) => !addresses[key]);
  if (missing.length > 0) {
    throw new Error(
      `Foundry completed without reporting required contract address(es) for "${networkRecord.networkId}": ${missing.join(', ')}.`
    );
  }

  return addresses;
}

async function ensureContracts(networkRecord) {
  const savedAddresses = networkRecord.contractAddresses;
  const required = ['baseRBAC', 'auditVault'];
  if (networkRecord.tokenSettings?.enabled !== false) required.push('customToken');
  if (networkRecord.nftSettings?.enabled === true) required.push('chainForgerNFT');

  const hasSavedAddresses = required.some((key) => savedAddresses?.[key]);
  if (!hasSavedAddresses) {
    return deployContracts(networkRecord);
  }

  const missing = required.filter((key) => !savedAddresses?.[key]);
  if (missing.length > 0) {
    throw new Error(
      `Saved contract address metadata for "${networkRecord.networkId}" is incomplete: ${missing.join(', ')}.`
    );
  }

  const provider = new ethers.JsonRpcProvider(networkRecord.directRpcUrl);
  try {
    for (const key of required) {
      const code = await provider.getCode(savedAddresses[key]);
      if (code === '0x') {
        throw new Error(
          `Saved ${key} address ${savedAddresses[key]} has no code on the restored chain. Refusing to deploy duplicate contracts.`
        );
      }
    }
  } finally {
    provider.destroy();
  }

  return savedAddresses;
}

module.exports = {
  createDeploymentEnvironment,
  deployContracts,
  ensureContracts,
  parseContractAddresses
};
