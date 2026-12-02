# ChainForger contracts

Foundry builds and deploys the Solidity contracts; Anvil runs each Public network and stores its blockchain state. The backend remains responsible for creating, stopping, restarting, and deleting Anvil processes.

## Contracts

- `BaseRBAC.sol` defines administrator, operator, and auditor roles.
- `AuditVault.sol` stores append-only audit records.
- `CustomToken.sol` provides the optional ERC-20 configured for a network.
- `ChainForgerNFT.sol` provides the optional ERC-721 collection configured for a network.
- `AppStorage.sol` provides a shared string key-value store and emits a `ValueStored` event for every write.

## Build and test

From this directory:

```shell
forge build
forge test
```

## Public-network deployment

When the backend creates an isolated Public network, it starts Anvil with a network-specific state file, then runs:

```shell
forge script script/Deploy.s.sol:DeployScript --rpc-url http://127.0.0.1:<port> --broadcast
```

The backend supplies the token and NFT settings from that network's configuration. `BaseRBAC` and `AuditVault` are always deployed; `CustomToken` and `ChainForgerNFT` are deployed when enabled. The resulting addresses are stored as deployment metadata so they can be checked against the restored Anvil state instead of redeployed on each restart.

For new Anvil processes, the configured block gas limit and initial base fee
are passed to Anvil. The base fee is entered in gwei and can change in later
blocks under EIP-1559.

The script's default private key is the standard Anvil development key. Use this deployment flow only with local development networks; never use that key on a public chain.

## Prototype storage

`AppStorage` is deployed separately, so existing networks and their deployed
contracts are not changed. With a funded development signer in the
`PRIVATE_KEY` environment variable, an operator can deploy it to a local,
protected node using:

```shell
forge script script/DeployAppStorage.s.sol:DeployAppStorage --rpc-url <node-rpc-url> --broadcast
```

Never commit a private key. The contract itself does not restrict callers;
gateway role checks do not protect a directly accessible node. Newly spawned
Anvil processes and newly created Docker containers publish node RPC on host
loopback, but existing nodes retain their previous bindings. New Docker
deployments use separate bridges, yet Docker Desktop testing showed that a
container on another bridge could reach a node's loopback-published RPC via
`host.docker.internal`. Local processes may also bypass the gateway; do not
expose this setup to untrusted workloads.

The backend indexes `ValueStored` events by signature from any emitting
contract on a managed running network. Records include the emitting contract
address, sender, network, workspace owner, transaction and log position.
Authenticated workspace members can read recent records at
`GET /api/networks/<networkId>/state`. Indexing is asynchronous and replays
history after restart.
