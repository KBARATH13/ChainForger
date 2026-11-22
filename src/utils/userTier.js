const getUserTier = (user) =>
  user?.role === 'admin' ? 'tier1_admin' : user?.tier || 'tier2_owner';

module.exports = getUserTier;
