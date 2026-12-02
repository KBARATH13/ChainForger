require('dotenv').config();
const express = require('express');
const cors = require('cors');
const connectDB = require('./src/config/db');
const networkManager = require('./src/services/networkManager');
const { startVolumeCleanup } = require('./src/services/networkVolumes');

// Route modules
const authRoutes = require('./src/routes/auth');
const userRoutes = require('./src/routes/userRoutes');
const networkRoutes = require('./src/routes/networkRoutes');
const auditRoutes = require('./src/routes/auditRoutes');
const rpcRoutes = require('./src/routes/rpcRoutes');

const app = express();
const PORT = process.env.PORT || 4000;

// Global Middleware & CORS Bridge
app.use(cors());
app.use(express.json());

// Public Health Check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'ChainForger BaaS Backend Control Plane',
    timestamp: new Date().toISOString()
  });
});

// Mount Route Modules
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/networks', networkRoutes);
app.use('/api/audit-logs', auditRoutes);
app.use('/api/gateway', rpcRoutes);
app.use('/api/rpc', rpcRoutes);

const startBackend = async () => {
  const connection = await connectDB();
  if (connection) {
    startVolumeCleanup(networkManager.docker, networkManager.statesDir);
    try {
      const resumedNetworks = await networkManager.resumeManagedNetworks();
      if (resumedNetworks.length > 0) {
        console.log(`[NetworkManager] Resumed managed networks: ${resumedNetworks.join(', ')}`);
      }
      await networkManager.syncWithInfrastructure();
    } catch (err) {
      console.error('[NetworkManager] Managed network recovery failed:', err.message);
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[ChainForger Control Plane] Gateway online at http://0.0.0.0:${PORT} (http://localhost:${PORT})`);
  });
};

startBackend().catch((err) => {
  console.error('[ChainForger Startup Error]', err.message);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[ChainForger Control Plane] Gateway online at http://0.0.0.0:${PORT} (http://localhost:${PORT})`);
  });
});

module.exports = app;
