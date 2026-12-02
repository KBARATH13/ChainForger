// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ChainForgerNFT} from "../src/ChainForgerNFT.sol";

contract ChainForgerNFTTest is Test {
    ChainForgerNFT internal nft;
    address internal admin = address(0xAD01);
    address internal operator = address(0x0F01);
    address internal recipient = address(0xBEEF);

    function setUp() public {
        vm.startPrank(admin);
        nft = new ChainForgerNFT(
            "ChainForger Assets",
            "CFA",
            ChainForgerNFT.MintingPolicy.STRICT_UNIQUE,
            2,
            admin
        );
        nft.grantOperator(operator);
        vm.stopPrank();
    }

    function test_OperatorCanMintMetadataNftsUpToCap() public {
        vm.startPrank(operator);
        assertEq(nft.mintAsset(recipient, "ipfs://asset-1"), 1);
        assertEq(nft.mintAsset(recipient, "ipfs://asset-2"), 2);
        vm.stopPrank();

        assertEq(nft.totalMinted(), 2);
        assertEq(nft.ownerOf(1), recipient);
        assertEq(nft.tokenURI(1), "ipfs://asset-1");

        vm.prank(operator);
        vm.expectRevert(bytes("Max unique 1-of-1 supply cap reached"));
        nft.mintAsset(recipient, "ipfs://asset-3");
    }

    function test_NonOperatorCannotMint() public {
        vm.prank(recipient);
        vm.expectRevert();
        nft.mintAsset(recipient, "ipfs://unauthorized");
    }
}
