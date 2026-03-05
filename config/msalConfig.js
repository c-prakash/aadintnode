'use strict';

require('dotenv').config();

/**
 * MSAL Node ConfidentialClientApplication configuration.
 * All secrets are read from environment variables — never hardcoded.
 */
const msalConfig = {
  auth: {
    clientId: process.env.CLIENT_ID,
    authority: `https://login.microsoftonline.com/${process.env.TENANT_ID}`,
    clientSecret: process.env.CLIENT_SECRET,
  },
  system: {
    loggerOptions: {
      loggerCallback(logLevel, message, containsPii) {
        if (!containsPii && process.env.NODE_ENV === 'development') {
          console.log(`[MSAL] ${message}`);
        }
      },
      piiLoggingEnabled: false,
      logLevel: 2, // Warning
    },
  },
};

/**
 * Scopes required for delegated access:
 *  - openid / profile / offline_access  : standard OIDC
 *  - User.Read                           : read signed-in user's profile
 *  - GroupMember.Read.All                : check group membership
 *    (requires admin consent in Azure AD)
 */
const LOGIN_SCOPES = [
  'openid',
  'profile',
  'offline_access',
  'User.Read',
  'GroupMember.Read.All',
];

const REDIRECT_URI = process.env.REDIRECT_URI || 'http://localhost:3000/auth/callback';
const POST_LOGOUT_REDIRECT_URI = process.env.POST_LOGOUT_REDIRECT_URI || 'http://localhost:3000';
const REQUIRED_GROUP_ID = process.env.REQUIRED_GROUP_ID;

if (!process.env.CLIENT_ID || !process.env.TENANT_ID || !process.env.CLIENT_SECRET) {
  throw new Error(
    'Missing required Azure AD environment variables. ' +
    'Copy .env.example to .env and fill in CLIENT_ID, TENANT_ID, and CLIENT_SECRET.'
  );
}

if (!REQUIRED_GROUP_ID) {
  throw new Error('REQUIRED_GROUP_ID is not set. Add it to your .env file.');
}

module.exports = {
  msalConfig,
  LOGIN_SCOPES,
  REDIRECT_URI,
  POST_LOGOUT_REDIRECT_URI,
  REQUIRED_GROUP_ID,
};
