const express = require('express');
const { execSync } = require('child_process');
const path = require('path');

const router = express.Router();

// POST /api/internal/reload-nginx
//
// Called by the build worker (apps/builder) after a successful deployment.
// The worker sends this request instead of running the script directly because:
//   - The builder runs in Fargate (a container with no SSH or direct EC2 access)
//   - The API runs on the same EC2 instance as nginx, so it can run shell commands
//   - A shared secret keeps this endpoint private without needing user JWT auth
//
// Approach 1 (this endpoint) — API call from the builder:
//   PRO:  nginx reloads within seconds of a deployment finishing
//   PRO:  one code path, easy to trace in logs
//   CON:  builder needs INTERNAL_API_SECRET env var + network access to the API
//   BEST FOR: production
//
// Approach 2 (cron job) — generate-config.js runs every 30 seconds on EC2:
//   PRO:  completely decoupled, works even if the API is temporarily down
//   PRO:  no secret to manage between builder and API
//   CON:  new deployments take up to 30 seconds to go live instead of ~5 seconds
//   BEST FOR: getting started, simpler ops
//
// We implement BOTH. The cron job is the fallback; the API call makes it fast.
router.post('/reload-nginx', (req, res) => {
  const incomingSecret = req.headers['x-internal-secret'];

  if (!incomingSecret || incomingSecret !== process.env.INTERNAL_API_SECRET) {
    console.log('Rejected internal reload-nginx call — wrong secret');
    return res.status(401).json({ error: 'Invalid internal secret' });
  }

  console.log('nginx reload requested via internal API');

  try {
    // The generate-config.js script lives in infra/nginx/ relative to the repo root
    // __dirname is apps/api/src/routes/ so we go up 4 levels to reach the repo root
    const scriptPath = path.join(__dirname, '../../../../infra/nginx/generate-config.js');

    execSync(`node ${scriptPath}`, {
      timeout: 30 * 1000, // 30 second timeout
      encoding: 'utf8',
    });

    console.log('nginx config regenerated successfully');
    res.json({ message: 'nginx config reloaded' });

  } catch (err) {
    console.error('nginx reload failed:', err.message);
    res.status(500).json({
      error: 'nginx reload failed',
      // Include the actual error so operators can debug
      // This endpoint is internal-only so leaking error details is fine
      detail: err.message,
    });
  }
});

module.exports = router;
