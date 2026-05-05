// Deployment status values - using an object instead of an enum because this is plain JS
// Both the API (which updates status) and the dashboard (which displays it) import this
const DEPLOYMENT_STATUS = {
  QUEUED: 'queued',       // Job is in SQS, not yet picked up by a builder
  BUILDING: 'building',   // Fargate task is running the build
  SUCCESS: 'success',     // Build finished, files are in S3
  FAILED: 'failed',       // Build exited with a non-zero code
};

// AWS region we deploy everything in
// Mumbai was chosen because of low latency for Indian users
const AWS_REGION = 'ap-south-1';

// Subdomain pattern for deployed projects: <project-name>.myvercel.dev
const DEPLOYMENT_DOMAIN = 'myvercel.dev';

module.exports = {
  DEPLOYMENT_STATUS,
  AWS_REGION,
  DEPLOYMENT_DOMAIN,
};
