const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

const UserSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: [254, 'Email must be 254 characters or fewer'],
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Email must be valid']
    },
    password: {
      type: String,
      minlength: 6,
      maxlength: 128,
      select: false // Exclude from query results by default
    },
    companyName: {
      type: String,
      required: [true, 'Company or individual name is required'],
      trim: true,
      maxlength: [100, 'Company or individual name must be 100 characters or fewer']
    },
    companyNameKey: {
      type: String,
      select: false
    },
    isOrganizationOwner: {
      type: Boolean,
      default: false,
      select: false
    },
    walletAddress: {
      type: String,
      lowercase: true,
      trim: true,
      unique: true,
      sparse: true
    },
    nonce: {
      type: String,
      default: () => crypto.randomBytes(16).toString('hex')
    },
    nonceExpiresAt: {
      type: Date,
      default: () => new Date(Date.now() + 5 * 60 * 1000)
    },
    inviteTokenHash: {
      type: String,
      select: false
    },
    inviteExpiresAt: {
      type: Date,
      select: false
    },
    role: {
      type: String,
      enum: ['admin', 'developer', 'auditor'],
      default: 'developer'
    },
    tier: {
      type: String,
      enum: ['tier1_admin', 'tier2_owner', 'tier3_member'],
      default: 'tier2_owner'
    },
    workspaceType: {
      type: String,
      enum: ['company', 'individual'],
      default: 'company'
    },
    workspaceOwnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true
    },
    membershipStatus: {
      type: String,
      enum: ['active', 'invited', 'suspended', 'revoked'],
      default: 'active',
      index: true
    },
    permissions: {
      canCreateNetwork: {
        type: Boolean,
        default: false
      },
      canDeleteNetwork: {
        type: Boolean,
        default: false
      },
      canStopNetwork: {
        type: Boolean,
        default: true
      },
      canRestartNetwork: {
        type: Boolean,
        default: true
      },
      canViewLogs: {
        type: Boolean,
        default: true
      }
    },
    apiKey: {
      type: String,
      unique: true,
      index: true,
      default: () => `cfg_live_${crypto.randomBytes(24).toString('hex')}`
    },
    inviteCode: {
      type: String,
      sparse: true,
      index: true
    }
  },
  {
    timestamps: true
  }
);

UserSchema.index(
  { companyNameKey: 1 },
  { unique: true, partialFilterExpression: { isOrganizationOwner: true } }
);

// Hash password before saving
UserSchema.pre('save', async function () {
  if (!this.isModified('password') || !this.password) {
    return;
  }
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});

// Instance method to compare password
UserSchema.methods.comparePassword = async function (candidatePassword) {
  if (!this.password) return false;
  return bcrypt.compare(candidatePassword, this.password);
};

// Instance method to regenerate SIWE nonce
UserSchema.methods.generateNonce = function () {
  this.nonce = crypto.randomBytes(16).toString('hex');
  this.nonceExpiresAt = new Date(Date.now() + 5 * 60 * 1000);
  return this.nonce;
};

UserSchema.methods.generateInviteToken = function () {
  const token = `CFG-INV-${crypto.randomBytes(18).toString('hex').toUpperCase()}`;
  this.inviteTokenHash = crypto.createHash('sha256').update(token).digest('hex');
  this.inviteExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  return token;
};

// Instance method to rotate API key
UserSchema.methods.rotateApiKey = function () {
  this.apiKey = `cfg_live_${crypto.randomBytes(24).toString('hex')}`;
  return this.apiKey;
};

// Instance method to generate invite code
UserSchema.methods.generateInviteCode = function () {
  this.inviteCode = `CFG-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  return this.inviteCode;
};

module.exports = mongoose.model('User', UserSchema);
