'use strict';

const express = require('express');
const { ConfidentialClientApplication } = require('@azure/msal-node');
const crypto = require('crypto');

const {
  msalConfig,
  LOGIN_SCOPES,
  REDIRECT_URI,
  POST_LOGOUT_REDIRECT_URI,
  REQUIRED_GROUP_ID,
} = require('../config/msalConfig');
const { getUserProfile, isUserInGroup } = require('../services/graphService');

const router = express.Router();

// One shared MSAL instance for the lifetime of the process
const msalClient = new ConfidentialClientApplication(msalConfig);

// ---------------------------------------------------------------------------
// GET /auth/login
// Builds the Azure AD authorization URL and redirects the browser.
// ---------------------------------------------------------------------------
router.get('/login', async (req, res) => {
  try {
    // PKCE state stored in session to guard against CSRF
    const state = crypto.randomBytes(16).toString('hex');
    req.session.oauthState = state;

    const authCodeUrlParams = {
      scopes: LOGIN_SCOPES,
      redirectUri: REDIRECT_URI,
      state,
      prompt: 'select_account', // always show account picker
    };

    const authUrl = await msalClient.getAuthCodeUrl(authCodeUrlParams);
    return res.redirect(authUrl);
  } catch (err) {
    console.error('[Auth] Error generating auth URL:', err);
    return res.status(500).json({ error: 'Failed to initiate authentication.' });
  }
});

// ---------------------------------------------------------------------------
// GET /auth/callback
// Azure AD posts the authorization code here. Exchange it for tokens,
// then check group membership before allowing access.
// ---------------------------------------------------------------------------
router.get('/callback', async (req, res) => {
  const { code, state, error, error_description } = req.query;

  // Azure returned an error
  if (error) {
    console.error('[Auth] Azure AD error:', error, error_description);
    return res.redirect(`/?error=${encodeURIComponent(error_description || error)}`);
  }

  // Validate CSRF state
  if (!state || state !== req.session.oauthState) {
    console.error('[Auth] State mismatch — possible CSRF attack.');
    return res.redirect('/?error=invalid_state');
  }
  delete req.session.oauthState;

  try {
    const tokenResponse = await msalClient.acquireTokenByCode({
      code,
      scopes: LOGIN_SCOPES,
      redirectUri: REDIRECT_URI,
    });

    // --- Group membership check (server-side, never exposed to client) ---
    const inGroup = await isUserInGroup(tokenResponse.accessToken, REQUIRED_GROUP_ID);

    if (!inGroup) {
      console.warn(
        `[Auth] Access denied for ${tokenResponse.account.username} — not in required group.`
      );
      // Clear any partial session data
      req.session.destroy(() => {});
      return res.redirect('/auth/denied');
    }

    // Fetch the user's profile from Graph to store display info in session
    const profile = await getUserProfile(tokenResponse.accessToken);

    // Persist only what the server needs — access token stays server-side
    req.session.account = {
      homeAccountId: tokenResponse.account.homeAccountId,
      username: tokenResponse.account.username,
      name: profile.displayName,
      email: profile.mail || profile.userPrincipalName,
      jobTitle: profile.jobTitle || '',
      department: profile.department || '',
    };
    req.session.authorized = true;

    // Store the access token server-side for any subsequent Graph calls
    req.session.accessToken = tokenResponse.accessToken;

    const returnTo = req.session.returnTo || '/';
    delete req.session.returnTo;
    return res.redirect(returnTo);
  } catch (err) {
    console.error('[Auth] Token exchange / group check failed:', err);
    return res.redirect('/?error=auth_failed');
  }
});

// ---------------------------------------------------------------------------
// GET /auth/logout
// Clears the local session and redirects to Azure AD's logout endpoint.
// ---------------------------------------------------------------------------
router.get('/logout', (req, res) => {
  const logoutUri =
    `https://login.microsoftonline.com/${process.env.TENANT_ID}/oauth2/v2.0/logout` +
    `?post_logout_redirect_uri=${encodeURIComponent(POST_LOGOUT_REDIRECT_URI)}`;

  req.session.destroy((err) => {
    if (err) console.error('[Auth] Session destroy error:', err);
    return res.redirect(logoutUri);
  });
});

// ---------------------------------------------------------------------------
// GET /auth/denied
// Shown when a successfully authenticated user lacks group membership.
// ---------------------------------------------------------------------------
router.get('/denied', (req, res) => {
  // Return JSON for API consumers; the SPA will render a friendly page
  res.status(403).sendFile('index.html', { root: 'public' });
});

module.exports = router;
