'use strict';

const express = require('express');
const { isAuthenticated, isAuthorized } = require('../middleware/authMiddleware');

const router = express.Router();

// ---------------------------------------------------------------------------
// GET /api/session
// Returns the current session status. Safe to call without auth — the client
// uses this to decide which view to render on first load.
// ---------------------------------------------------------------------------
router.get('/session', (req, res) => {
  if (!req.session?.account) {
    return res.json({ authenticated: false, authorized: false });
  }

  return res.json({
    authenticated: true,
    authorized: req.session.authorized === true,
    user: req.session.account,
  });
});

// ---------------------------------------------------------------------------
// GET /api/profile
// Returns the full user profile. Requires authentication AND authorisation.
// ---------------------------------------------------------------------------
router.get('/profile', isAuthenticated, isAuthorized, (req, res) => {
  return res.json({ user: req.session.account });
});

module.exports = router;
