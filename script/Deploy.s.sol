// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "forge-std/Script.sol";
import "../src/BaseRBAC.sol";
import "../src/AuditVault.sol";
import "../src/CustomToken.sol";
import "../src/ChainForgerNFT.sol";

/**
 * @title DeployScript
 * @dev Deploys the ChainForger contracts configured for one local network.
 * Accepts optional PRIVATE_KEY from environment or defaults to the standard Foundry/Anvil dev key.
 */
contract DeployScript is Script {
    // Default Anvil Account (0) private key for local development
    uint256 constant DEFAULT_DEV_KEY = 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80;

    function run() external {
        // Read PRIVATE_KEY if provided, otherwise fallback to standard default key
        uint256 deployerKey = vm.envOr("PRIVATE_KEY", DEFAULT_DEV_KEY);
        address deployer = vm.addr(deployerKey);

        console.log("Deploying ChainForger contracts with deployer:", deployer);

        vm.startBroadcast(deployerKey);

        // 1. Deploy BaseRBAC
        BaseRBAC baseRBAC = new BaseRBAC(deployer);
        console.log("BaseRBAC deployed at:", address(baseRBAC));

        // 2. Deploy AuditVault
        AuditVault auditVault = new AuditVault(deployer);
        console.log("AuditVault deployed at:", address(auditVault));

        // 3. Deploy the optional fungible token using the network configuration.
        if (vm.envOr("TOKEN_ENABLED", true)) {
            string memory tokenName = vm.envOr("TOKEN_NAME", string("ChainForger Token"));
            string memory tokenSymbol = vm.envOr("TOKEN_SYMBOL", string("CFG"));
            uint256 decimalsValue = vm.envOr("TOKEN_DECIMALS", uint256(18));
            require(decimalsValue <= type(uint8).max, "Token decimals exceed uint8");
            uint256 initialSupply = vm.envOr("TOKEN_INITIAL_SUPPLY", uint256(1_000_000));
            CustomToken token = new CustomToken(
                tokenName,
                tokenSymbol,
                uint8(decimalsValue),
                initialSupply,
                deployer,
                deployer
            );
            console.log("CustomToken deployed at:", address(token));
        }

        // 4. Deploy the optional NFT collection using the network configuration.
        if (vm.envOr("NFT_ENABLED", false)) {
            string memory nftName = vm.envOr("NFT_NAME", string("ChainForger NFT"));
            string memory nftSymbol = vm.envOr("NFT_SYMBOL", string("CFNFT"));
            string memory policyName = vm.envOr("NFT_POLICY", string("STRICT_UNIQUE"));
            uint256 maxSupply = vm.envOr("NFT_MAX_SUPPLY", uint256(0));
            ChainForgerNFT.MintingPolicy policy;

            if (keccak256(bytes(policyName)) == keccak256(bytes("STRICT_UNIQUE"))) {
                policy = ChainForgerNFT.MintingPolicy.STRICT_UNIQUE;
            } else if (keccak256(bytes(policyName)) == keccak256(bytes("MULTI_MINT_SERIES"))) {
                policy = ChainForgerNFT.MintingPolicy.MULTI_MINT_SERIES;
            } else {
                revert("Unsupported NFT minting policy");
            }

            ChainForgerNFT nft = new ChainForgerNFT(nftName, nftSymbol, policy, maxSupply, deployer);
            console.log("ChainForgerNFT deployed at:", address(nft));
        }

        console.log("--- Deployment Completed Successfully ---");

        vm.stopBroadcast();
    }
}
