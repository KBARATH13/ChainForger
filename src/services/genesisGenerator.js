const { encodeRlp } = require('ethers');

/**
 * Genesis Generator Service
 * Dynamically constructs geth-compatible Clique PoA and Besu IBFT2 genesis models.
 */
class GenesisGenerator {
  /**
   * Generate an EVM-compliant genesis JSON object
   * @param {Object} options
   */
  static generateGenesis({
    chainId = 1337,
    consensus = 'clique', // 'clique', 'pos', 'ibft'
    blockTime = 2,
    gasLimit = '0x1fffffffffffff',
    baseFee = 1_000_000_000,
    signers = ['0xa5e70e48acb99a0d31dad3d8f10df85e8cf5102c'],
    faucetAllocations = {},
    signerBalance = 10000n * 10n ** 18n,
    epoch = 30000
  }) {
    if (consensus === 'clique' || consensus === 'ibft') {
      if (!Number.isSafeInteger(Number(chainId)) || Number(chainId) < 1) {
        throw new Error('Clique chainId must be a positive safe integer.');
      }
      if (!Number.isSafeInteger(Number(blockTime)) || Number(blockTime) < 1) {
        throw new Error('Clique blockTime must be a positive integer.');
      }
      if (!Number.isSafeInteger(Number(epoch)) || Number(epoch) < 1) {
        throw new Error('Clique epoch must be a positive integer.');
      }
      if (!Array.isArray(signers) || signers.length === 0 ||
          signers.some((signer) => typeof signer !== 'string' || !/^0x[0-9a-f]{40}$/i.test(signer) ||
            /^0x0{40}$/i.test(signer))) {
        throw new Error('Clique signers must be a non-empty list of nonzero addresses.');
      }
      signers = signers.map((signer) => signer.toLowerCase()).sort();
      if (new Set(signers).size !== signers.length) {
        throw new Error('Clique signer addresses must be unique.');
      }
      const gasLimitString = String(gasLimit);
      if ((typeof gasLimit === 'number' && !Number.isSafeInteger(gasLimit)) ||
          !/^(?:\d+|0x[0-9a-f]+)$/i.test(gasLimitString) ||
          BigInt(gasLimitString) < 1n || BigInt(gasLimitString) > 0xffffffffffffffffn) {
        throw new Error('Clique gasLimit must be a positive 64-bit integer.');
      }
      gasLimit = `0x${BigInt(gasLimitString).toString(16)}`;
    }

    // Construct Clique extradata vanity (32 bytes 0x00) + signers (20 bytes each) + seal (65 bytes 0x00)
    let extradata;
    if (consensus === 'ibft') {
      extradata = encodeRlp([
        `0x${'00'.repeat(32)}`,
        signers.map((signer) => signer.toLowerCase()),
        '0x',
        '0x00000000',
        []
      ]);
    } else {
      extradata = '0x' + '00'.repeat(32);
      for (const signer of signers) {
        const cleanSigner = signer.toLowerCase().replace('0x', '');
        extradata += cleanSigner;
      }
      extradata += '00'.repeat(65);
    }

    const alloc = {};
    if ((typeof signerBalance !== 'bigint' && !/^\d+$/.test(String(signerBalance))) ||
      BigInt(signerBalance) < 0n) {
    throw new Error('Clique signerBalance must be a non-negative integer in wei.');
    }

    const baseFeeString = String(baseFee);
    if (!/^\d+$/.test(baseFeeString) || BigInt(baseFeeString) > 0xffffffffffffffffffffffffffffffffn) {
    throw new Error('Clique baseFee must be a non-negative 128-bit integer in wei.');
    }

    // Pre-allocate initial signer accounts.
    for (const signer of signers) {
      alloc[signer.toLowerCase().replace('0x', '')] = {
      balance: `0x${BigInt(signerBalance).toString(16)}`
      };
    }

    // Allocate custom faucet recipients
    for (const [address, balanceHex] of Object.entries(faucetAllocations)) {
      alloc[address.toLowerCase().replace('0x', '')] = {
        balance: balanceHex.startsWith('0x') ? balanceHex : `0x${BigInt(balanceHex).toString(16)}`
      };
    }

    const config = {
      chainId: Number(chainId),
      homesteadBlock: 0,
      eip150Block: 0,
      eip155Block: 0,
      eip158Block: 0,
      byzantiumBlock: 0,
      constantinopleBlock: 0,
      petersburgBlock: 0,
      istanbulBlock: 0,
      berlinBlock: 0,
      londonBlock: 0
    };

    if (consensus === 'clique') {
      config.clique = {
        period: Number(blockTime),
        epoch: Number(epoch)
      };
    } else if (consensus === 'ibft') {
      config.ibft2 = {
        blockperiodseconds: Number(blockTime),
        epochlength: Number(epoch),
        requesttimeoutseconds: 4
      };
    } else {
      // simulated pos / ethash base
      config.ethash = {};
    }

    return {
      config,
      difficulty: '1',
      gasLimit: gasLimit.startsWith('0x') ? gasLimit : `0x${parseInt(gasLimit).toString(16)}`,
      baseFeePerGas: `0x${BigInt(baseFeeString).toString(16)}`,
      extradata,
      alloc
    };
  }
}

module.exports = GenesisGenerator;

