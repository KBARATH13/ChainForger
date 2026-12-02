// Consortium deployments use the same isolated multi-node topology engine as
// private networks, with consensus constrained to Besu IBFT 2.0 by the runtime.

const { spawnDockerContainer } = require('./privateNetwork');

module.exports = { spawnDockerContainer };

