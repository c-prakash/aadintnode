'use strict';

/**
 * Ensures the request has an active, authenticated session.
 * Returns 401 JSON for API routes, redirects to /auth/login for page routes.
 */
function isAuthenticated(req, res, next) {
  if (req.session?.account) {
    return next();
  }

  if (req.path.startsWith('/api/')) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  // Store the original URL so we can redirect back after login
  req.session.returnTo = req.originalUrl;
  return res.redirect('/auth/login');
}

/**
 * Ensures the authenticated user is authorised (is a member of the required group).
 * Must be used after isAuthenticated.
 */
function isAuthorized(req, res, next) {
  if (req.session?.authorized) {
    return next();
  }

  if (req.path.startsWith('/api/')) {
    return res.status(403).json({ error: 'Access denied. You are not a member of the required group.' });
  }

  return res.redirect('/auth/denied');
}

module.exports = { isAuthenticated, isAuthorized };
