const express = require('express');
const axios = require('axios');
const prisma = require('../lib/prisma');
const requireAuth = require('../middleware/auth');
const { sendBuildJob } = require('../services/sqs');

const router = express.Router();

// GET /api/projects - list all projects for the logged-in user
router.get('/', requireAuth, async (req, res) => {
  try {
    const projects = await prisma.project.findMany({
      where: { userId: req.user.id },
      // Include the most recent deployment so the dashboard can show current status
      include: {
        deployments: {
          orderBy: { createdAt: 'desc' },
          take: 1, // only the latest one
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    console.log(`Fetching projects for user: ${req.user.email} (${projects.length} found)`);
    res.json({ projects });
  } catch (err) {
    console.error('Error fetching projects:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/projects/:id - get one project with its deployments
router.get('/:id', requireAuth, async (req, res) => {
  try {
    const project = await prisma.project.findFirst({
      where: {
        id: req.params.id,
        userId: req.user.id, // make sure users can only see their own projects
      },
      include: {
        deployments: { orderBy: { createdAt: 'desc' } },
        envVariables: true,
      },
    });

    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    res.json({ project });
  } catch (err) {
    console.error('Error fetching project:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/projects - create a new project (connect a GitHub repo)
router.post('/', requireAuth, async (req, res) => {
  try {
    const { name, repoUrl, branch, buildCommand, outputDir, subdomain } = req.body;

    if (!name || !repoUrl || !subdomain) {
      return res.status(400).json({ error: 'name, repoUrl, and subdomain are required' });
    }

    const project = await prisma.project.create({
      data: {
        name,
        repoUrl,
        branch: branch || 'main',
        buildCommand: buildCommand || 'npm run build',
        outputDir: outputDir || 'dist',
        subdomain,
        userId: req.user.id,
      },
    });

    console.log('Created new project:', project.name, 'for user:', req.user.email);
    res.status(201).json({ project });
  } catch (err) {
    // Prisma throws a specific error code when a unique constraint fails
    if (err.code === 'P2002') {
      return res.status(409).json({ error: 'A project with that subdomain already exists' });
    }
    console.error('Error creating project:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/projects/:id - remove a project and all its deployments
router.delete('/:id', requireAuth, async (req, res) => {
  try {
    // Check the project belongs to this user before deleting
    const project = await prisma.project.findFirst({
      where: { id: req.params.id, userId: req.user.id },
    });

    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    // onDelete: Cascade in the schema means deployments and env vars are deleted automatically
    await prisma.project.delete({ where: { id: req.params.id } });

    console.log('Deleted project:', project.name);
    res.json({ message: 'Project deleted', project });
  } catch (err) {
    console.error('Error deleting project:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/projects/:id/deploy - manually trigger a deployment without pushing code
// Useful for re-deploying after changing env vars, or deploying for the first time
router.post('/:id/deploy', requireAuth, async (req, res) => {
  try {
    // --- Find the project and make sure it belongs to this user ---
    const project = await prisma.project.findFirst({
      where: { id: req.params.id, userId: req.user.id },
    });

    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    // --- Get the user's GitHub token to fetch the latest commit ---
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { githubToken: true },
    });

    if (!user?.githubToken) {
      return res.status(400).json({ error: 'No GitHub token on file. Please log in with GitHub again.' });
    }

    // --- Fetch the latest commit from GitHub API ---
    // We need the commit hash and message for the deployment record
    // Parse owner and repo from the URL: https://github.com/owner/repo → owner, repo
    const urlParts = project.repoUrl.replace(/\.git$/, '').split('/');
    const repoOwner = urlParts[urlParts.length - 2];
    const repoName = urlParts[urlParts.length - 1];

    console.log(`Fetching latest commit for ${repoOwner}/${repoName} on ${project.branch}...`);

    let commitHash;
    let commitMessage;

    try {
      const commitRes = await axios.get(
        `https://api.github.com/repos/${repoOwner}/${repoName}/commits/${project.branch}`,
        {
          headers: {
            Authorization: `Bearer ${user.githubToken}`,
            'User-Agent': 'vercel-clone-app',
          },
        }
      );
      commitHash = commitRes.data.sha;
      commitMessage = commitRes.data.commit.message;
    } catch (githubErr) {
      // If GitHub API fails, we still deploy — just with a placeholder commit hash
      console.log('Could not fetch latest commit from GitHub:', githubErr.message);
      commitHash = 'manual-deploy-' + Date.now();
      commitMessage = 'Manual deploy (commit info unavailable)';
    }

    console.log(`Latest commit: ${commitHash.substring(0, 7)} — "${commitMessage}"`);

    // --- Fetch env variables for this project ---
    const envVariables = await prisma.envVariable.findMany({
      where: { projectId: project.id },
      select: { key: true, value: true },
    });

    // --- Create the deployment record ---
    const deployment = await prisma.deployment.create({
      data: {
        projectId: project.id,
        commitHash,
        commitMessage,
        status: 'QUEUED',
      },
    });

    // --- Push the build job to SQS ---
    await sendBuildJob({
      deploymentId: deployment.id,
      projectId: project.id,
      repoUrl: project.repoUrl,
      branch: project.branch,
      commitHash,
      commitMessage,
      buildCommand: project.buildCommand,
      outputDir: project.outputDir,
      githubToken: user.githubToken, // TODO: decrypt before use once encryption is added
      envVars: envVariables,
    });

    console.log('Manual deploy queued: deployment', deployment.id);

    // 202 = "Accepted" — we received the request and queued the work, but it's not done yet
    res.status(202).json({
      message: 'Deployment queued',
      deploymentId: deployment.id,
    });

  } catch (err) {
    console.error('Error triggering manual deploy:', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
