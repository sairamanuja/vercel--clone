const express = require('express');
const router = express.Router();
const deploymentService = require('../services/deploymentService');

// GET /api/deployments - list all deployments (optionally filter by project)
router.get('/', async (req, res, next) => {
  try {
    const { projectId } = req.query;
    const deployments = await deploymentService.listDeployments(projectId);
    res.json({ deployments });
  } catch (err) {
    // Pass to error handler middleware instead of crashing the server
    next(err);
  }
});

// GET /api/deployments/:id - get one deployment with its status and logs URL
router.get('/:id', async (req, res, next) => {
  try {
    const deployment = await deploymentService.getDeployment(req.params.id);

    if (!deployment) {
      return res.status(404).json({ error: 'Deployment not found' });
    }

    res.json({ deployment });
  } catch (err) {
    next(err);
  }
});

// POST /api/deployments - trigger a new deployment manually (not via webhook)
router.post('/', async (req, res, next) => {
  try {
    const { projectId, branch, commitSha } = req.body;

    if (!projectId || !branch) {
      return res.status(400).json({ error: 'projectId and branch are required' });
    }

    const deployment = await deploymentService.createDeployment({ projectId, branch, commitSha });

    console.log('Manual deployment triggered for project:', projectId);

    // 202 means "accepted" - the job is queued but not done yet
    // This is more accurate than 201 because the build happens asynchronously
    res.status(202).json({ deployment });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
