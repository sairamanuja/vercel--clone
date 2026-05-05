// Load env vars first — nothing else should run before this
require('dotenv').config();

const express = require('express');
const cors = require('cors');

const authRoutes = require('./routes/auth');
const deploymentRoutes = require('./routes/deployments');
const projectRoutes = require('./routes/projects');
const webhookRoutes = require('./routes/webhook');
const errorHandler = require('./middleware/errorHandler');

const app = express();
const PORT = process.env.PORT || 3001;

// CORS first — applies to all routes including the webhook
app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:3000',
  credentials: true,
}));

// IMPORTANT: Mount the webhook router BEFORE express.json()
//
// The GitHub webhook signature verification (HMAC-SHA256) requires the raw request
// bytes exactly as GitHub sent them. express.json() consumes and parses those bytes —
// once it runs, the raw body is gone and we can't verify the signature.
//
// The webhook router uses express.raw() internally on its own routes, which
// intercepts the body BEFORE express.json() can touch it.
app.use('/webhook', webhookRoutes);

// Now parse JSON for all other routes
app.use(express.json());

// Health check — AWS load balancers and ECS health checks call this
// It must respond quickly with 200 or the container gets restarted
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Auth routes — GitHub OAuth flow + JWT verification
// Mounted at /auth (not /api/auth) so the GitHub callback URL stays clean
app.use('/auth', authRoutes);

// API routes — all the CRUD stuff for the dashboard
app.use('/api/deployments', deploymentRoutes);
app.use('/api/projects', projectRoutes);

// Global error handler — must be registered LAST
// Express recognizes it as an error handler because it has 4 arguments (err, req, res, next)
app.use(errorHandler);

app.listen(PORT, () => {
  console.log(`API server started on port ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`Frontend URL: ${process.env.FRONTEND_URL || 'http://localhost:3000'}`);
});
