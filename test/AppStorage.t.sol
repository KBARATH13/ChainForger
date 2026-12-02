// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {AppStorage} from "../src/AppStorage.sol";

contract AppStorageTest is Test {
    AppStorage private appStorage;

    event ValueStored(address indexed sender, string key, string value, uint256 timestamp);

    function setUp() public {
        appStorage = new AppStorage();
    }

    function testStoreOverwriteAndReadValues() public {
        assertEq(appStorage.getValue("missing"), "");
        vm.expectEmit(true, false, false, true);
        emit ValueStored(address(this), "prototype_key", "hello_chainforger", block.timestamp);
        appStorage.setValue("prototype_key", "hello_chainforger");
        assertEq(appStorage.getValue("prototype_key"), "hello_chainforger");
        appStorage.setValue("prototype_key", "updated");
        assertEq(appStorage.getValue("prototype_key"), "updated");
        assertEq(appStorage.getValue("other_key"), "");
    }
}
