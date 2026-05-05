const express = require('express');
const crypto = require('crypto');
const prisma = require('../lib/prisma');
const { sendBuildJob } = require('../services/sqs');

const router = express.Router();

// POST /webhook/github
// GitHub calls this URL every time someone pushes code to a connected repository.
// This is the heart of the whole system — a push here triggers the entire build pipeline.
//
// IMPORTANT: This route uses express.raw() instead of express.json().
// We need the raw request bytes to verify GitHub's HMAC signature.
// If express.json() runs first, the raw bytes are gone and we can't verify.
// That's why in index.js, this router is mounted BEFORE express.json().
router.post('/github', express.raw({ type: 'application/json' }), async (req, res) => {
  const signature = req.headers['x-hub-signature-256'];
  const event = req.headers['x-github-event'];

  console.log('Webhook received, event:', event);

  // --- Step 1: Verify the webhook signature ---
  // GitHub signs every webhook payload with our GITHUB_WEBHOOK_SECRET using HMAC-SHA256.
  // We recompute the expected signature and compare — if it doesn't match,
  // someone is sending fake requests to our URL and we should reject them.
  if (!verifySignature(req.body, signature)) {
    console.log('Webhook signature verification failed — rejecting request');
    return res.status(401).json({ error: 'Invalid signature' });
  }

  // We only care about push events — ignore stars, forks, PRs, issues, etc.
  if (event !== 'push') {
    console.log('Ignoring non-push event:', event);
    return res.json({ message: 'Event ignored' });
  }

  // --- Step 2: Parse the payload ---
  // req.body is a raw Buffer at this point (because express.raw was used)
  // We parse it ourselves after signature verification
  let payload;
  try {
    payload = JSON.parse(req.body.toString());
  } catch (err) {
    return res.status(400).json({ error: 'Invalid JSON in webhook body' });
  }

  const repoUrl = payload.repository.clone_url;
  // GitHub sends the branch as "refs/heads/main" — we just want "main"
  const branch = payload.ref.replace('refs/heads/', '');
  const head_commit = payload.head_commit;

  // head_commit is null for branch deletions — ignore those
  if (!head_commit) {
    return res.json({ message: 'No commit to build (branch deleted?)' });
  }

  const commitHash = head_commit.id;
  const commitMessage = head_commit.message;

  console.log(`Webhook received for repo: ${repoUrl}`);
  console.log(`Branch: ${branch}, Commit: ${commitHash.substring(0, 7)}`);

  // --- Step 3: Find the matching project in our database ---
  // We match by both repoUrl AND branch — a project can have different branches
  // configured (e.g. staging on "develop", production on "main")
  const project = await prisma.project.findFirst({
    where: {
      repoUrl: repoUrl,
      branch: branch,
    },
  });

  if (!project) {
    // This isn't an error — someone might push to a repo that isn't connected yet
    console.log('No matching project for webhook, ignoring');
    return res.json({ message: 'no matching project' });
  }

  console.log('Found matching project:', project.name, '(id:', project.id + ')');

  // --- Step 4: Fetch env variables for this project ---
  // We include them in the SQS message so the builder can write a .env file
  // without needing its own database connection (it gets everything it needs in one message)
  const envVariables = await prisma.envVariable.findMany({
    where: { projectId: project.id },
    select: { key: true, value: true }, // never return the id — only what the builder needs
  });

  // --- Step 5: Get the user's GitHub token for cloning (needed for private repos) ---
  const projectOwner = await prisma.user.findUnique({
    where: { id: project.userId },
    select: { githubToken: true },
  });

  // --- Step 6: Create a Deployment record in the database ---
  // Status starts as QUEUED — the builder will update it to BUILDING, then READY or FAILED
  const deployment = await prisma.deployment.create({
    data: {
      projectId: project.id,
      commitHash: commitHash,
      commitMessage: commitMessage,
      status: 'QUEUED',
    },
  });

  console.log('Deployment record created:', deployment.id);

  // --- Step 7: Push the build job to SQS ---
  // The builder worker is polling SQS and will pick this up within seconds
  await sendBuildJob({
    deploymentId: deployment.id,
    projectId: project.id,
    repoUrl: project.repoUrl,
    branch: project.branch,
    commitHash: commitHash,
    commitMessage: commitMessage,
    buildCommand: project.buildCommand,
    outputDir: project.outputDir,
    // TODO: encrypt the token before putting it in SQS messages
    // For now it's plain text — this is fine for a portfolio demo but not production
    githubToken: projectOwner?.githubToken || null,
    envVars: envVariables,
  });

  console.log('Build queued: deployment', deployment.id);

  // Respond quickly — GitHub will retry if we take more than 10 seconds
  res.json({ message: 'build queued', deploymentId: deployment.id });
});

// verifySignature: recomputes the HMAC-SHA256 signature and compares it to what GitHub sent
// Returns true if they match, false if they don't
function verifySignature(body, signature) {
  if (!signature) {
    console.log('No signature header — is GITHUB_WEBHOOK_SECRET set on the GitHub webhook?');
    return false;
  }

  if (!process.env.GITHUB_WEBHOOK_SECRET) {
    // In development, skip verification if secret isn't configured
    // NEVER do this in production
    console.log('Warning: GITHUB_WEBHOOK_SECRET not set, skipping signature check');
    return true;
  }

  // Compute what the signature SHOULD be using our secret
  const expectedSignature = 'sha256=' + crypto
    .createHmac('sha256', process.env.GITHUB_WEBHOOK_SECRET)
    .update(body)
    .digest('hex');

  // timingSafeEqual prevents timing attacks:
  // a normal string comparison (===) returns early on the first mismatch,
  // which leaks information about how many characters matched.
  // timingSafeEqual always takes the same amount of time regardless of where it differs.
  try {
    return crypto.timingSafeEqual(
      Buffer.from(signature),
      Buffer.from(expectedSignature)
    );
  } catch {
    // timingSafeEqual throws if the buffers are different lengths
    return false;
  }
}

module.exports = router;
