/**
 * ChainForger Services Aggregator
 * Re-exports modular client, auth, user, and network services.
 */
export * from './client';
export * from './authService';
export * from './userService';
export * from './networkService';

import * as client from './client';
import * as authService from './authService';
import * as userService from './userService';
import * as networkService from './networkService';

export default {
  ...client,
  ...authService,
  ...userService,
  ...networkService
};
