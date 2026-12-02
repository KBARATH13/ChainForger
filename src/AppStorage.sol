// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract AppStorage {
    mapping(string => string) private values;

    event ValueStored(address indexed sender, string key, string value, uint256 timestamp);

    function setValue(string calldata key, string calldata value) external {
        values[key] = value;
        emit ValueStored(msg.sender, key, value, block.timestamp);
    }

    function getValue(string calldata key) external view returns (string memory) {
        return values[key];
    }
}
