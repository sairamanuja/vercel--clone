# Builder image - this runs inside an ECS Fargate task
# It picks up a job from SQS, clones the repo, installs deps, builds, then uploads to S3
# We use Node 20 on Alpine because it's small (~180MB vs ~900MB for the full image)
FROM node:20-alpine

# Install git so we can clone repos, and aws-cli to upload to S3
RUN apk add --no-cache git python3 py3-pip && \
    pip3 install awscli --break-system-packages

WORKDIR /app

# Copy the builder script in
COPY builder.js .
COPY package.json .

# Install only what the builder needs (not the whole monorepo)
RUN npm install

# The builder reads SQS_QUEUE_URL and other config from environment variables
# These are injected by ECS task definition - never hardcoded in the image
CMD ["node", "builder.js"]
