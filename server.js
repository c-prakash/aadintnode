'use strict';

require('dotenv').config();

const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const path = require('path');
const MemoryStore = require('memorystore')(session);

const authRoutes = require('./routes/authRoutes');
const appRoutes = require('./routes/appRoutes');

const app = express();
const PORT = process.env.PORT || 3000;

// ---------------------------------------------------------------------------
// Security headers
// Tighten CSP so the SPA can only load resources from this origin.
// ---------------------------------------------------------------------------
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"], // inline styles only from this origin
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null,
      },
    },
    // Prevent clickjacking
    frameguard: { action: 'deny' },
  })
);

// ---------------------------------------------------------------------------
// Body parser
// ---------------------------------------------------------------------------
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

// ---------------------------------------------------------------------------
// Server-side session
// Tokens and user data are stored in the session, never sent to the client.
// MemoryStore is used here; swap for connect-mongo / connect-redis in production.
// ---------------------------------------------------------------------------
app.use(
  session({
    secret: process.env.SESSION_SECRET || (() => {
      if (process.env.NODE_ENV === 'production') {
        throw new Error('SESSION_SECRET must be set in production.');
      }
      console.warn('[Server] SESSION_SECRET not set — using insecure default for dev only.');
      return 'dev-only-insecure-secret-change-me';
    })(),
    resave: false,
    saveUninitialized: false,
    store: new MemoryStore({
      checkPeriod: 86_400_000, // prune expired entries every 24 h
    }),
    cookie: {
      httpOnly: true,                                    // not accessible from JS
      secure: process.env.NODE_ENV === 'production',     // HTTPS only in prod
      sameSite: 'lax',                                   // CSRF protection
      maxAge: 8 * 60 * 60 * 1000,                        // 8 hours
    },
    name: 'aad.sid', // don't expose default 'connect.sid' name
  })
);

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
app.use('/auth', authRoutes);
app.use('/api', appRoutes);

// Serve the SPA for all other GET requests (catch-all must be last)
app.use(express.static(path.join(__dirname, 'public')));

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ---------------------------------------------------------------------------
// Global error handler
// ---------------------------------------------------------------------------
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('[Server] Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
app.listen(PORT, () => {
  console.log(`[Server] Listening on http://localhost:${PORT}`);
  console.log(`[Server] Environment: ${process.env.NODE_ENV || 'development'}`);
});

module.exports = app;
