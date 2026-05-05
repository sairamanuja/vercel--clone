# Builder worker Docker image
# This runs inside ECS Fargate — one container per build job
#
# We use node:18-alpine because:
# - Alpine is tiny (~180MB vs ~900MB for full Debian) — faster to pull in ECS
# - Node 18 LTS is stable and well-supported

FROM node:18-alpine

# Install git — we need it to clone repos
# --no-cache avoids caching the package index (keeps image smaller)
RUN apk add --no-cache git

# Set working directory inside the container
WORKDIR /app

# Copy package.json first, THEN run npm install, THEN copy source files.
# This is a Docker caching trick: if only src files change (not package.json),
# Docker reuses the cached "npm install" layer and skips reinstalling dependencies.
# Without this order, any source file change would trigger a full npm install.
COPY package.json .
RUN npm install --production

# Copy the source code
COPY src/ ./src/

# Environment variables are injected by the ECS task definition at runtime
# We don't hardcode them here — see infra/docker/builder/ for the task definition
# Required: DATABASE_URL, SQS_QUEUE_URL, S3_BUCKET_NAME, AWS_REGION
# AWS credentials come from the ECS task IAM role (not env vars) in production

CMD ["node", "src/index.js"]
