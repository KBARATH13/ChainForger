const express = require('express');
const router = express.Router();

const web2AuthRoutes = require('./web2AuthRoutes');
const web3AuthRoutes = require('./web3AuthRoutes');
const userRoutes = require('../userRoutes');

// Mount Web2 routes (register, login)
router.use('/', web2AuthRoutes);

// Mount Web3 routes (nonce, web3-login, wallet-register)
router.use('/', web3AuthRoutes);

// Mount User/Account routes under /api/auth as well for 100% backward compatibility
router.use('/', userRoutes);

module.exports = router;
