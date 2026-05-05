#!/usr/bin/env node

// generate-config.js - reads the current deployments from the API and writes nginx.conf
// Then reloads nginx so the new routes take effect without dropping connections
//
// This runs on the EC2 instance. It's called:
//   - After a successful deployment (via webhook from the API)
//   - On a cron every 5 minutes as a backup in case the webhook was missed

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const TEMPLATE_PATH = path.join(__dirname, 'nginx.conf.template');
const OUTPUT_PATH = '/etc/nginx/nginx.conf';
const API_URL = process.env.API_URL || 'http://localhost:3001';
const S3_BUCKET = process.env.S3_BUCKET_NAME;

async function fetchDeployments() {
  // We only want to route to successful deployments - not ones that are still building
  const response = await fetch(`${API_URL}/api/deployments?status=success`);
  if (!response.ok) {
    throw new Error(`API returned ${response.status}`);
  }
  const data = await response.json();
  return data.deployments;
}

// buildServerBlock: generates one nginx server block for a deployment
// Each project gets its own subdomain pointing at its folder in S3
function buildServerBlock(deployment) {
  const subdomain = `${deployment.projectId}.${process.env.APP_DOMAIN || 'myvercel.dev'}`;
  const s3Path = `${S3_BUCKET}/${deployment.projectId}/${deployment.id}`;

  return `
    server {
        listen 80;
        server_name ${subdomain};

        location / {
            # Proxy static files from S3
            # S3 handles storage so we don't need disk space on the EC2 instance
            proxy_pass https://${s3Path}.s3.${process.env.AWS_REGION || 'ap-south-1'}.amazonaws.com;
            proxy_set_header Host ${s3Path}.s3.${process.env.AWS_REGION || 'ap-south-1'}.amazonaws.com;

            # Try the exact path first, then fall back to index.html for SPAs
            proxy_intercept_errors on;
            error_page 404 = /index.html;
        }
    }`;
}

async function main() {
  console.log('Generating nginx config...');

  const deployments = await fetchDeployments();
  console.log(`Found ${deployments.length} successful deployments`);

  const serverBlocks = deployments.map(buildServerBlock).join('\n');

  const template = fs.readFileSync(TEMPLATE_PATH, 'utf8');
  const config = template.replace('{{SERVER_BLOCKS}}', serverBlocks);

  fs.writeFileSync(OUTPUT_PATH, config);
  console.log('Wrote nginx config to', OUTPUT_PATH);

  // nginx -s reload sends SIGHUP to the master process - it gracefully reloads
  // without dropping active connections (unlike a full restart)
  execSync('nginx -s reload');
  console.log('nginx reloaded successfully');
}

main().catch(err => {
  console.error('generate-config failed:', err.message);
  process.exit(1);
});
