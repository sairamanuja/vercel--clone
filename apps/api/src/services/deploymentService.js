const sqsService = require('./sqsService');
const { DEPLOYMENT_STATUS } = require('@vercel-clone/shared');

// In-memory store for now - replace with real DB queries later
// Each deployment tracks its own status so the dashboard can poll for updates
let deployments = [];

async function listDeployments(projectId) {
  if (projectId) {
    // Filter down to just this project's deployments
    return deployments.filter(d => d.projectId === projectId);
  }
  return deployments;
}

async function getDeployment(id) {
  return deployments.find(d => d.id === id) || null;
}

// createDeployment: save a new deployment record and push a build job to SQS
// The actual building happens in a separate Fargate container that reads from SQS
async function createDeployment({ projectId, branch, commitSha }) {
  const deployment = {
    id: String(Date.now()),
    projectId,
    branch,
    commitSha: commitSha || null,
    status: DEPLOYMENT_STATUS.QUEUED,
    createdAt: new Date().toISOString(),
    // S3 URL where the build output will live once the build finishes
    deploymentUrl: null,
  };

  deployments.push(deployment);
  console.log('Deployment record created:', deployment.id);

  // Send the build job to SQS so a Fargate task can pick it up
  // We pass the deployment ID so the builder can update our status when done
  await sqsService.sendBuildJob({
    deploymentId: deployment.id,
    projectId,
    branch,
    commitSha,
  });

  return deployment;
}

// handleWebhookPush: called when GitHub sends a push event
// We look up which project owns this repo and trigger a deployment
async function handleWebhookPush({ repoUrl, branch, commitSha }) {
  // TODO: look up project by repoUrl from the database
  // For now we just log and show the structure
  console.log('Webhook push for repo:', repoUrl, 'branch:', branch);

  // In production: const project = await db.query('SELECT * FROM projects WHERE repo_url = $1', [repoUrl])
  // Then call createDeployment with project.id
}

// updateDeploymentStatus: called by the Fargate builder via API to report progress
async function updateDeploymentStatus(id, status, deploymentUrl = null) {
  const deployment = deployments.find(d => d.id === id);

  if (!deployment) {
    throw new Error(`Deployment ${id} not found`);
  }

  deployment.status = status;
  if (deploymentUrl) {
    deployment.deploymentUrl = deploymentUrl;
  }

  console.log(`Deployment ${id} status updated to: ${status}`);
  return deployment;
}

module.exports = {
  listDeployments,
  getDeployment,
  createDeployment,
  handleWebhookPush,
  updateDeploymentStatus,
};
