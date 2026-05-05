# Vercel Clone

A self-hosted deployment platform that works like a mini Vercel. You connect a GitHub repository, and every time you push code it automatically clones the repo, installs dependencies, runs your build command, uploads the output to S3, and serves it live on a subdomain (`yourproject.myvercel.dev`) — all within a few minutes and with zero manual steps.

---

## Architecture

```
GitHub push
    │
    ▼ webhook POST
API Gateway (REST API + webhook entry point)
    │
    ├──► /webhook ──► SQS (build job queue)
    │                      │
    │                      ▼ dequeue
    │              Fargate build task
    │              Clone → Install → Build → Upload output → S3
    │
    └──► /api/* ──► ECS Fargate (Express API) ──► RDS PostgreSQL
                                │
                                ▼ update status
                          EC2 instance
                          ├── Config Generator (reads routes, writes nginx.conf, reloads)
                          └── Nginx (reverse proxy: *.myvercel.dev → S3 files)
                                │
                                ▼
                          Visitors (*.myvercel.dev)
```

**Packages in this repo:**

- `apps/api` — Express backend. Handles GitHub webhooks, triggers builds, tracks deployment status in Postgres.
- `apps/dashboard` — Next.js frontend. Lets you connect repos, view deployments, and open live URLs.
- `packages/shared` — Constants and type definitions imported by both apps (e.g. `DEPLOYMENT_STATUS`).
- `infra/docker/builder` — Dockerfile for the Fargate build task that actually runs `git clone && npm install && npm run build`.
- `infra/nginx` — Nginx config template + a Node script that regenerates `nginx.conf` after each deploy and reloads nginx.
- `infra/scripts` — One-time EC2 setup script.

---

## How to run locally

**Prerequisites:** Node.js 20+, npm 9+

1. **Clone and install dependencies**
   ```bash
   git clone <this-repo>
   cd vercel-clone
   npm install
   ```

2. **Set up environment variables**
   ```bash
   cp apps/api/.env.example apps/api/.env
   cp apps/dashboard/.env.example apps/dashboard/.env
   # Edit both files and fill in your values
   ```

3. **Start both apps at once**
   ```bash
   npm run dev
   ```
   - API runs at `http://localhost:3001`
   - Dashboard runs at `http://localhost:3000`

4. **To run them separately**
   ```bash
   npm run dev:api        # just the Express backend
   npm run dev:dashboard  # just the Next.js frontend
   ```

5. **Test the API**
   ```bash
   curl http://localhost:3001/health
   curl http://localhost:3001/api/projects
   ```

---

## AWS Services used and why

| Service | Why we use it |
|---|---|
| **API Gateway** | Single HTTPS entry point for both the webhook and the REST API. Handles TLS termination and rate limiting without us writing any code for it. |
| **SQS** | Decouples receiving a GitHub webhook (must respond in < 10s) from actually running the build (takes 1–3 minutes). The webhook handler just drops a message in the queue and returns 200 immediately. |
| **ECS Fargate (API)** | Runs the Express backend. Fargate means we don't manage EC2 instances — we just define the container and AWS handles scaling, patching, and placement. |
| **ECS Fargate (Builder)** | Each build runs in its own short-lived container. The container is thrown away after the build, so one bad build can't affect others. Fargate auto-scales: 10 simultaneous pushes = 10 containers. |
| **RDS PostgreSQL** | Stores projects and deployment history. Postgres was chosen because it's battle-tested and Fargate can't use SQLite (no shared disk). |
| **S3** | Stores the built static files (HTML, CSS, JS, images). S3 is infinitely scalable and dirt cheap for static files. Nginx proxies requests to S3 rather than serving files from disk. |
| **EC2 (Nginx)** | One small EC2 instance runs Nginx as a reverse proxy. It listens on `*.myvercel.dev` and routes each subdomain to the right folder in S3. A script regenerates `nginx.conf` after every deployment and does a graceful reload. |

> **Region:** Everything is deployed in `ap-south-1` (Mumbai) for low latency to Indian users.
