const NFT_POLICIES = new Set(['STRICT_UNIQUE', 'MULTI_MINT_SERIES']);

function badRequest(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function integer(value, field, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  if ((typeof value !== 'number' && typeof value !== 'string') ||
      (typeof value === 'string' && !/^\d+$/.test(value))) {
    throw badRequest(`${field} must be an integer.`);
  }
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < min || result > max) {
    throw badRequest(`${field} must be an integer between ${min} and ${max}.`);
  }
  return result;
}

function text(value, field, { min = 1, max = 80 } = {}) {
  if (typeof value !== 'string') throw badRequest(`${field} must be a string.`);
  const result = value.trim();
  if (result.length < min || result.length > max) {
    throw badRequest(`${field} must contain between ${min} and ${max} characters.`);
  }
  return result;
}

function symbol(value, field) {
  const result = text(value, field, { min: 1, max: 12 });
  if (!/^[A-Z0-9_$-]+$/i.test(result)) {
    throw badRequest(`${field} may contain only letters, numbers, underscore, dollar, or hyphen.`);
  }
  return result;
}

function normalizeNativeCurrency(value, isManaged) {
  const source = value || {};
  const funding = integer(
    source.faucetInitialFunding ?? 10000,
    'nativeCurrency.faucetInitialFunding',
    { min: 0, max: 1_000_000_000 }
  );
  const currencySymbol = symbol(source.symbol ?? 'CFE', 'nativeCurrency.symbol');
  if (currencySymbol.length > 6) {
    throw badRequest('nativeCurrency.symbol must contain at most 6 characters for MetaMask compatibility.');
  }
  return {
    name: text(source.name ?? 'ChainForger Ether', 'nativeCurrency.name', { max: 64 }),
    symbol: currencySymbol,
    faucetInitialFunding: funding,
    scope: isManaged ? 'validator-accounts' : 'pre-funded-anvil-accounts'
  };
}

function normalizeToken(value, category) {
  const source = value || {};
  const enabled = source.enabled === undefined
    ? category === 'public'
    : source.enabled === true || source.enabled === 'true';
  if (enabled && category !== 'public') {
    throw badRequest('ERC-20 deployment is currently supported only for Public Anvil networks.');
  }
  if (!enabled) return { enabled: false };
  const decimals = integer(source.decimals ?? 18, 'tokenSettings.decimals', { min: 0, max: 255 });
  const initialSupply = integer(source.initialSupply ?? 1_000_000, 'tokenSettings.initialSupply', {
    min: 0,
    max: 1_000_000_000_000
  });
  if (initialSupply > 0 &&
      BigInt(initialSupply) * 10n ** BigInt(decimals) > (1n << 256n) - 1n) {
    throw badRequest('tokenSettings.initialSupply and decimals must produce an ERC-20 supply within uint256.');
  }
  return {
    enabled: true,
    name: text(source.name ?? 'ChainForger Governance', 'tokenSettings.name', { max: 64 }),
    symbol: symbol(source.symbol ?? 'CFG', 'tokenSettings.symbol'),
    decimals,
    initialSupply
  };
}

function normalizeNft(value, category) {
  const source = value || {};
  const enabled = source.enabled === undefined
    ? category === 'public'
    : source.enabled === true || source.enabled === 'true';
  if (enabled && category !== 'public') {
    throw badRequest('ERC-721 deployment is currently supported only for Public Anvil networks.');
  }
  if (!enabled) return { enabled: false };
  const policy = source.policy ?? 'STRICT_UNIQUE';
  if (!NFT_POLICIES.has(policy)) {
    throw badRequest(`nftSettings.policy must be one of: ${[...NFT_POLICIES].join(', ')}.`);
  }
  return {
    enabled: true,
    name: text(source.name ?? 'Enterprise Proof-of-Asset', 'nftSettings.name', { max: 64 }),
    symbol: symbol(source.symbol ?? 'EPOA', 'nftSettings.symbol'),
    policy,
    maxSupply: integer(source.maxSupply ?? 1000, 'nftSettings.maxSupply', {
      min: 0,
      max: 1_000_000_000
    })
  };
}

function normalizeGas(value, { zeroGasRequested = false, managed = false } = {}) {
  const source = value || {};
  const zeroGasMode = source.zeroGasMode ?? zeroGasRequested;
  if (typeof zeroGasMode !== 'boolean') {
    throw badRequest('gasParameters.zeroGasMode must be a boolean.');
  }
  const blockGasLimitText = String(source.blockGasLimit ?? 30000000);
  if (!/^\d+$/.test(blockGasLimitText) || BigInt(blockGasLimitText) < 1n ||
      BigInt(blockGasLimitText) > 0xffffffffffffffffn) {
    throw badRequest('gasParameters.blockGasLimit must be a positive 64-bit integer.');
  }
  const baseFee = zeroGasMode
    ? 0
    : integer(source.baseFee ?? 1, 'gasParameters.baseFee', { min: 0 });
  return {
    blockGasLimit: blockGasLimitText,
    baseFee,
    zeroGasMode,
    ...(managed ? { minimumGasPriceWei: '1' } : {}),
    scope: managed
      ? zeroGasMode
        ? 'zero-base-fee-with-1-wei-minimum-gas-price'
        : 'configured-base-fee-with-1-wei-minimum-gas-price'
      : zeroGasMode ? 'zero-base-fee' : 'configured'
  };
}

function rejectUnsupported(value, field, { allowed = false } = {}) {
  if (value === undefined || value === null || value === allowed) return;
  if (value === true || value === false) {
    if (!value) return;
  }
  throw badRequest(`${field} is not available and cannot be represented as applied.`);
}

function normalizeNetworkOptions(options = {}) {
  const templateCategory = (options.templateCategory || 'public').toLowerCase();
  if (!['public', 'private', 'consortium'].includes(templateCategory)) {
    throw badRequest('templateCategory must be public, private, or consortium.');
  }
  const isManaged = templateCategory !== 'public';
  const type = options.type || (isManaged ? 'docker' : 'anvil');
  if (!['anvil', 'docker', 'geth'].includes(type)) {
    throw badRequest('type must be anvil, docker, or geth.');
  }
  if (templateCategory === 'public' && type !== 'anvil') {
    throw badRequest('Public deployments require the native Anvil runtime.');
  }
  if (isManaged && type === 'anvil') {
    throw badRequest('Private and Consortium deployments require a managed Docker runtime.');
  }

  let consensus = (options.consensus || (isManaged ? 'clique' : 'instant')).toLowerCase();
  const isLegacyPublicRecovery =
    options.reuseExisting === true &&
    templateCategory === 'public' &&
    type === 'anvil' &&
    consensus === 'clique';
  if (isLegacyPublicRecovery) {
    consensus = 'instant';
  }
  const expectedConsensus = isManaged ? 'clique' : 'instant';
  if (consensus !== expectedConsensus) {
    throw badRequest(
      `${templateCategory} deployments support only ${isManaged ? 'Geth Clique' : 'Anvil instant/sequential block production'} in this phase.`
    );
  }

  const templateDefaults = {
    public: { port: 8545, chainId: 31338, blockTime: 2 },
    private: { port: 8550, chainId: 1337, blockTime: 1 },
    consortium: { port: 8552, chainId: 2026, blockTime: 3 }
  }[templateCategory];
  const port = integer(options.port ?? templateDefaults.port, 'port', { min: 1, max: 65535 });
  const chainId = integer(options.chainId ?? templateDefaults.chainId, 'chainId', { min: 1 });
  const blockTime = integer(options.blockTime ?? templateDefaults.blockTime, 'blockTime', {
    min: isManaged ? 1 : 0,
    max: isManaged ? 86400 : 30
  });

  const participantCount = isManaged
    ? integer(options.participantCount ?? options.validatorSignerCount ?? 1, 'participantCount', {
        min: 1,
        max: 20
      })
    : 1;
  const validatorSignerCount = templateCategory === 'consortium'
    ? integer(options.validatorSignerCount ?? participantCount, 'validatorSignerCount', {
        min: 1,
        max: 16
      })
    : participantCount;

  if (templateCategory === 'consortium' && validatorSignerCount !== participantCount) {
    throw badRequest('participantCount and validatorSignerCount must match for Consortium Clique deployments.');
  }

  rejectUnsupported(options.privateStateEncryption, 'privateStateEncryption');
  rejectUnsupported(options.strictWhitelist, 'strictWhitelist');
  rejectUnsupported(options.hybridMode, 'hybridMode');
  rejectUnsupported(options.interopRules?.crossModulePermissions, 'interopRules.crossModulePermissions');
  rejectUnsupported(options.interopRules?.quorumPercentage, 'interopRules.quorumPercentage');
  rejectUnsupported(options.interopRules?.bridgeMode, 'interopRules.bridgeMode');
  // The deploy route does not forward the internal reuseExisting flag.
  if (Array.isArray(options.validatorNodes) && options.validatorNodes.length > 0 &&
      !(isManaged && options.reuseExisting === true)) {
    throw badRequest('validatorNodes are generated from the deployment configuration and cannot be supplied.');
  }

  return {
    ...options,
    deploymentMethod: options.deploymentMethod === 'quick' ? 'quick' : 'advanced',
    templateCategory,
    type,
    consensus,
    port,
    chainId,
    blockTime,
    participantCount,
    validatorSignerCount,
    nativeCurrency: normalizeNativeCurrency(options.nativeCurrency, isManaged),
    tokenSettings: normalizeToken(options.tokenSettings, templateCategory),
    nftSettings: normalizeNft(options.nftSettings, templateCategory),
    gasParameters: normalizeGas(options.gasParameters, {
      zeroGasRequested: options.gasParameters?.zeroGasMode ?? isManaged,
      managed: isManaged
    }),
    interopRules: {}
  };
}

module.exports = {
  normalizeNetworkOptions,
  normalizeGas,
  normalizeNativeCurrency,
  normalizeNft,
  normalizeToken
};
