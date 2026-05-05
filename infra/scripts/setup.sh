#!/bin/bash
# setup.sh - first-time setup script for a fresh EC2 instance (Amazon Linux 2023)
# Run this once after you launch the EC2 instance that will host nginx
#
# Usage: sudo bash setup.sh

set -e  # Exit immediately if any command fails

echo "=== Installing Node.js 20 ==="
# Use the official NodeSource repo so we get a recent version
curl -fsSL https://rpm.nodesource.com/setup_20.x | bash -
yum install -y nodejs

echo "=== Installing nginx ==="
yum install -y nginx

echo "=== Installing git ==="
yum install -y git

echo "=== Setting up the config generator ==="
mkdir -p /opt/vercel-clone
cp -r /tmp/vercel-clone/infra/nginx /opt/vercel-clone/nginx
cd /opt/vercel-clone/nginx
npm install 2>/dev/null || echo "No package.json in nginx dir, skipping npm install"

echo "=== Setting up cron to regenerate nginx config every 5 minutes ==="
# This is a backup - the API also calls generate-config.js after each deployment
# The cron catches cases where the webhook was missed or the API was temporarily down
(crontab -l 2>/dev/null; echo "*/5 * * * * node /opt/vercel-clone/nginx/generate-config.js >> /var/log/nginx-config-gen.log 2>&1") | crontab -

echo "=== Starting nginx ==="
systemctl enable nginx
systemctl start nginx

echo "=== Done! ==="
echo "Next steps:"
echo "  1. Set environment variables in /etc/environment (API_URL, S3_BUCKET_NAME, AWS_REGION, APP_DOMAIN)"
echo "  2. Run: node /opt/vercel-clone/nginx/generate-config.js"
echo "  3. Point your wildcard DNS (*.myvercel.dev) at this EC2 instance's public IP"
