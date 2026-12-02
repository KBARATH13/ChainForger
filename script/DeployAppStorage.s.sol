// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Script, console} from "forge-std/Script.sol";
import {AppStorage} from "../src/AppStorage.sol";

contract DeployAppStorage is Script {
    function run() external returns (AppStorage storageContract) {
        uint256 deployerKey = vm.envUint("PRIVATE_KEY");
        vm.startBroadcast(deployerKey);
        storageContract = new AppStorage();
        vm.stopBroadcast();
        console.log("AppStorage deployed at:", address(storageContract));
    }
}
