const mongoose = require('mongoose');

const connectDB = async () => {
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/chainforger';

  try {
    const conn = await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 5000
    });
    try {
      const RpcGatewaySession = require('../models/RpcGatewaySession');
      const indexes = await RpcGatewaySession.collection.indexes();
      const ttlExpiryIndex = indexes.find((index) =>
        index.name === 'expiresAt_1' && index.expireAfterSeconds !== undefined
      );
      if (ttlExpiryIndex) {
        await RpcGatewaySession.collection.dropIndex(ttlExpiryIndex.name);
        console.log('[Database] Removed legacy gateway-session TTL index.');
      }
    } catch (err) {
      if (err.codeName !== 'NamespaceNotFound') {
        console.warn(`[Database Warning] Could not migrate gateway session expiry index: ${err.message}`);
      }
    }
    console.log(`[Database] MongoDB Connected: ${conn.connection.host}/${conn.connection.name}`);
    return conn;
  } catch (err) {
    console.warn(`[Database Warning] MongoDB connection failed (${err.message}).`);
    console.warn(`[Database Warning] Running in offline/fallback mode. Ensure MongoDB is running on ${uri} for persistence.`);
    return null;
  }
};

module.exports = connectDB;

