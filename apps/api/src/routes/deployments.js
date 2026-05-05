const express = require('express');
const prisma = require('../lib/prisma');
const requireAuth = require('../middleware/auth');

const router = express.Router();

// GET /api/deployments/:id
// Returns full deployment details including build logs
// We check the user owns the project before returning anything
router.get('/:id', requireAuth, async (req, res) => {
  try {
    const deployment = await prisma.deployment.findUnique({
      where: { id: req.params.id },
      // Include the project so we can check ownership
      include: {
        project: {
          select: { id: true, name: true, subdomain: true, userId: true },
        },
      },
    });

    if (!deployment) {
      return res.status(404).json({ error: 'Deployment not found' });
    }

    // Make sure this deployment's project belongs to the requesting user
    // Without this check, any logged-in user could read anyone's build logs
    if (deployment.project.userId !== req.user.id) {
      return res.status(403).json({ error: 'You do not have access to this deployment' });
    }

    res.json({ deployment });
  } catch (err) {
    console.error('Error fetching deployment:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/deployments/:id/logs
// Returns just the raw build logs as plain text
// Plain text is easier to display in a terminal-style log viewer on the frontend
router.get('/:id/logs', requireAuth, async (req, res) => {
  try {
    const deployment = await prisma.deployment.findUnique({
      where: { id: req.params.id },
      select: {
        buildLogs: true,
        status: true,
        project: { select: { userId: true } },
      },
    });

    if (!deployment) {
      return res.status(404).json({ error: 'Deployment not found' });
    }

    if (deployment.project.userId !== req.user.id) {
      return res.status(403).json({ error: 'You do not have access to this deployment' });
    }

    // Send as plain text so the browser/frontend can display it directly
    // without needing to unwrap a JSON object
    res.type('text/plain');
    res.send(deployment.buildLogs || '(no logs yet — build may still be starting)');
  } catch (err) {
    console.error('Error fetching logs:', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
