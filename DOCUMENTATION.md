# Vercel Clone — Full Project Documentation

Everything that was built, every decision that was made, and how all the pieces connect.

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Architecture Diagram](#2-architecture-diagram)
3. [Monorepo Structure](#3-monorepo-structure)
4. [How npm Workspaces Work](#4-how-npm-workspaces-work)
5. [The API App — Express Backend](#5-the-api-app--express-backend)
   - [Entry point — index.js](#entry-point--indexjs)
   - [Routing overview](#routing-overview)
   - [Webhook handler — routes/webhook.js](#webhook-handler--routeswebhookjs)
   - [Auth routes — routes/auth.js](#auth-routes--routesauthjs)
   - [Project routes — routes/projects.js](#project-routes--routesprojectsjs)
   - [Deployment routes — routes/deployments.js](#deployment-routes--routesdeploymentsjs)
   - [SQS service — services/sqs.js](#sqs-service--servicessqsjs)
   - [Auth middleware — middleware/auth.js](#auth-middleware--middlewareauthjs)
   - [Error handler — middleware/errorHandler.js](#error-handler--middlewareerrorhandlerjs)
   - [Prisma singleton — lib/prisma.js](#prisma-singleton--libprismajs)
6. [Database — Prisma + Neon PostgreSQL](#6-database--prisma--neon-postgresql)
   - [Schema models](#schema-models)
   - [Prisma commands](#prisma-commands)
   - [Seed data](#seed-data)
7. [GitHub OAuth Flow](#7-github-oauth-flow)
8. [JWT Authentication](#8-jwt-authentication)
9. [GitHub Webhook Pipeline](#9-github-webhook-pipeline)
   - [Signature verification](#signature-verification)
   - [Full webhook flow](#full-webhook-flow)
   - [Manual deploy endpoint](#manual-deploy-endpoint)
10. [The Builder Worker — ECS Fargate](#10-the-builder-worker--ecs-fargate)
    - [SQS polling loop — src/index.js](#sqs-polling-loop--srcindexjs)
    - [Build pipeline — src/build.js](#build-pipeline--srcbuildjs)
    - [S3 uploader — src/s3.js](#s3-uploader--srcs3js)
    - [Dockerfile](#dockerfile)
11. [The Dashboard App — Next.js Frontend](#11-the-dashboard-app--nextjs-frontend)
12. [Shared Package](#12-shared-package)
13. [Infrastructure Files](#13-infrastructure-files)
14. [All API Endpoints](#14-all-api-endpoints)
15. [Environment Variables Reference](#15-environment-variables-reference)
16. [How to Run Locally](#16-how-to-run-locally)
17. [What to Build Next](#17-what-to-build-next)

---

## 1. Project Overview

This is a self-hosted deployment platform that works like a mini Vercel. The core idea:

1. A developer connects a GitHub repository through the dashboard
2. Every git push fires a webhook to our API
3. The API verifies the webhook signature, finds the matching project in the database, creates a `Deployment` record, and pushes a build job to SQS
4. A Fargate container (the builder) picks up the job, clones the repo, installs dependencies, runs the build command, and uploads the output to S3
5. Nginx on EC2 reads the active deployment's S3 path and serves the files on `<subdomain>.myvercel.dev`

The whole platform is deployed in AWS `ap-south-1` (Mumbai).

---

## 2. Architecture Diagram

```
GitHub push
    │
    ▼ webhook POST
API Gateway (HTTPS entry point)
    │
    ├──► POST /webhook/github
    │         │
    │         ▼ verify HMAC signature
    │    Find project in DB (match repoUrl + branch)
    │         │
    │         ▼
    │       SQS Queue (build job)
    │         │
    │         ▼ dequeue
    │    Fargate Build Task (apps/builder/)
    │    ┌────────────────────────────────┐
    │    │ 1. git clone --depth 1         │
    │    │ 2. write .env file             │
    │    │ 3. npm ci / npm install        │
    │    │ 4. npm run build               │
    │    │ 5. upload /dist to S3          │
    │    │ 6. set isActive=true in DB     │
    │    └────────────────────────────────┘
    │         │
    │         ▼ upload complete
    │       S3 Bucket (build output)
    │
    └──► /api/* ──► ECS Fargate (Express API) ──► RDS / Neon PostgreSQL
                                │
                                ▼ isActive deployment
                          EC2 Instance
                          ├── Nginx (reverse proxy)
                          │     *.myvercel.dev → S3 files
                          └── Config Generator
                                regenerates nginx.conf every 5 min
                                │
                                ▼
                          Visitors (*.myvercel.dev)
```

---

## 3. Monorepo Structure

```
vercel-clone/
├── apps/
│   ├── api/                    ← Express backend (Node.js, port 3001)
│   │   ├── prisma/
│   │   │   ├── schema.prisma   ← database schema
│   │   │   └── seed.js         ← dummy data for development
│   │   ├── src/
│   │   │   ├── index.js        ← entry point, middleware setup
│   │   │   ├── lib/
│   │   │   │   └── prisma.js   ← singleton Prisma client
│   │   │   ├── middleware/
│   │   │   │   ├── auth.js     ← JWT verification
│   │   │   │   └── errorHandler.js
│   │   │   ├── routes/
│   │   │   │   ├── auth.js     ← GitHub OAuth + /auth/me
│   │   │   │   ├── deployments.js
│   │   │   │   ├── projects.js ← CRUD + manual deploy
│   │   │   │   └── webhook.js  ← POST /webhook/github
│   │   │   ├── services/
│   │   │   │   └── sqs.js      ← sendBuildJob()
│   │   │   └── utils/
│   │   │       └── logger.js
│   │   ├── .env                ← real env vars (git-ignored)
│   │   └── .env.example        ← template with comments
│   │
│   ├── builder/                ← Fargate build worker (Node.js)
│   │   ├── src/
│   │   │   ├── index.js        ← SQS polling loop
│   │   │   ├── build.js        ← 7-step build pipeline
│   │   │   └── s3.js           ← recursive S3 uploader
│   │   └── Dockerfile
│   │
│   └── dashboard/              ← Next.js frontend (port 3000)
│       ├── src/
│       │   ├── app/
│       │   │   ├── layout.js
│       │   │   ├── page.js     ← home — project list
│       │   │   └── auth/
│       │   │       └── callback/
│       │   │           └── page.js  ← OAuth landing page
│       │   ├── components/
│       │   │   ├── ProjectCard.js
│       │   │   └── DeploymentStatus.js
│       │   ├── hooks/
│       │   │   └── useProjects.js
│       │   ├── lib/
│       │   │   └── api.js      ← all fetch() calls go here
│       │   └── styles/
│       │       └── globals.css
│       └── next.config.js
│
├── packages/
│   └── shared/                 ← imported by both api and dashboard
│       └── src/
│           ├── constants.js    ← DEPLOYMENT_STATUS, AWS_REGION, etc.
│           └── types.js        ← JSDoc type definitions
│
├── infra/
│   ├── docker/builder/
│   │   └── Dockerfile          ← original builder Dockerfile (reference)
│   ├── nginx/
│   │   ├── nginx.conf.template ← template with {{SERVER_BLOCKS}}
│   │   └── generate-config.js  ← reads DB, writes nginx.conf, reloads
│   └── scripts/
│       └── setup.sh            ← EC2 first-time setup
│
├── .gitignore
├── package.json                ← root (workspaces + concurrently)
└── DOCUMENTATION.md
```

---

## 4. How npm Workspaces Work

The root `package.json` declares:

```json
{
  "workspaces": ["apps/*", "packages/*"]
}
```

This means every folder inside `apps/` and `packages/` is a separate npm package. npm manages all their dependencies together in one shared `node_modules/` at the root.

**Why this matters:**

- `npm install` at the root installs dependencies for all four packages at once
- Packages can reference each other by name without publishing to npm:
  ```js
  const { DEPLOYMENT_STATUS } = require('@vercel-clone/shared');
  // npm sees "@vercel-clone/shared": "*" in the package.json and links to packages/shared/
  ```
- Root scripts use `--workspace` to target one package or `concurrently` to run all:
  ```json
  "dev": "concurrently \"npm run dev --workspace=apps/api\" \"npm run dev --workspace=apps/dashboard\""
  ```

**React hoisting gotcha:** When Next.js was first installed, npm installed React locally inside `apps/dashboard/node_modules/` instead of hoisting it to the root. This created a duplicate React instance and caused prerender errors. The fix was to upgrade to Next.js 15 + React 19 so all packages agree on the same React version and npm can hoist it cleanly.

---

## 5. The API App — Express Backend

**Location:** `apps/api/`  
**Package name:** `@vercel-clone/api`  
**Port:** 3001

### Entry point — `index.js`

The most important thing about `index.js` is the **order** of middleware registration. Order matters in Express — middleware runs top to bottom for every request.

```js
app.use(cors(...))            // 1. CORS headers on everything

app.use('/webhook', ...)      // 2. Webhook BEFORE json parser (needs raw bytes)

app.use(express.json())       // 3. JSON parser for everything else

app.get('/health', ...)       // 4. Health check
app.use('/auth', ...)         // 5. OAuth routes
app.use('/api/projects', ...) // 6. Project CRUD + manual deploy
app.use('/api/deployments', ...)

app.use(errorHandler)         // 7. Error handler LAST
```

The single most critical ordering rule: **the webhook router must be mounted before `express.json()`**. The webhook signature verification needs the raw request bytes exactly as GitHub sent them. `express.json()` consumes and discards those bytes when it parses the body. If json parsing runs first, signature verification is impossible and we have to reject every webhook.

---

### Routing overview

| Mount point | Router file | Auth |
|---|---|---|
| `POST /webhook/github` | `routes/webhook.js` | HMAC signature (GitHub) |
| `GET /auth/github` | `routes/auth.js` | None |
| `GET /auth/github/callback` | `routes/auth.js` | None |
| `GET /auth/me` | `routes/auth.js` | JWT |
| `GET /api/projects` | `routes/projects.js` | JWT |
| `GET /api/projects/:id` | `routes/projects.js` | JWT |
| `POST /api/projects` | `routes/projects.js` | JWT |
| `DELETE /api/projects/:id` | `routes/projects.js` | JWT |
| `POST /api/projects/:id/deploy` | `routes/projects.js` | JWT |
| `GET /api/deployments` | `routes/deployments.js` | — |
| `GET /api/deployments/:id` | `routes/deployments.js` | — |

---

### Webhook handler — `routes/webhook.js`

This is the most important route in the entire project. Everything starts here.

**Route:** `POST /webhook/github`  
**Body parser:** `express.raw({ type: 'application/json' })` — raw bytes, not parsed JSON  
**Auth:** HMAC-SHA256 signature from GitHub (not our JWT)

The handler does exactly six things in order:

**1. Verify the signature**

GitHub signs every webhook payload with your `GITHUB_WEBHOOK_SECRET` using HMAC-SHA256. We recompute the expected signature and compare:

```js
const expectedSignature = 'sha256=' + crypto
  .createHmac('sha256', process.env.GITHUB_WEBHOOK_SECRET)
  .update(body)        // body is a raw Buffer here, not a string
  .digest('hex');
```

We use `crypto.timingSafeEqual()` instead of `===` for the comparison. A regular string comparison returns early on the first character mismatch — this leaks timing information that an attacker can exploit to guess the secret one character at a time. `timingSafeEqual` always takes the same amount of time no matter where strings differ.

**2. Filter to push events only**

GitHub sends webhooks for everything: stars, forks, PRs, issue comments, deployments. We only want push events. Everything else gets a `200 { message: "Event ignored" }` — we can't return 4xx because that would make GitHub think there's an error.

**3. Parse and extract commit info**

```js
const payload = JSON.parse(req.body.toString()); // req.body is still a Buffer here
const repoUrl = payload.repository.clone_url;
const branch  = payload.ref.replace('refs/heads/', ''); // "refs/heads/main" → "main"
const commitHash    = payload.head_commit.id;
const commitMessage = payload.head_commit.message;
```

`head_commit` is `null` for branch deletion events — we guard against that.

**4. Find the matching project**

```js
const project = await prisma.project.findFirst({
  where: { repoUrl: repoUrl, branch: branch }
});
```

We match on both `repoUrl` AND `branch` because a project can have different branches configured (e.g. `main` → production, `develop` → staging). If no project matches, we return `200 { message: "no matching project" }` — this isn't an error, the repo just isn't connected yet.

**5. Create a Deployment record**

```js
const deployment = await prisma.deployment.create({
  data: {
    projectId: project.id,
    commitHash,
    commitMessage,
    status: 'QUEUED',
  }
});
```

The deployment starts as `QUEUED`. The builder will update it to `BUILDING`, then `READY` or `FAILED`.

**6. Send the build job to SQS**

The SQS message includes everything the builder needs so it doesn't have to make its own DB queries:

```js
await sendBuildJob({
  deploymentId: deployment.id,
  projectId:    project.id,
  repoUrl:      project.repoUrl,
  branch:       project.branch,
  commitHash,
  commitMessage,
  buildCommand: project.buildCommand,  // e.g. "npm run build"
  outputDir:    project.outputDir,     // e.g. "dist"
  githubToken:  projectOwner.githubToken,  // for cloning private repos
  envVars:      envVariables,          // [{ key, value }, ...]
});
```

We respond with `200` immediately — GitHub expects a response in under 10 seconds. The actual build takes 1-3 minutes.

---

### Auth routes — `routes/auth.js`

Three routes. See [Section 7](#7-github-oauth-flow) for the full OAuth explanation.

**`GET /auth/github`** — builds the GitHub OAuth URL with the right scopes and redirects:
```
https://github.com/login/oauth/authorize?client_id=...&scope=read:user user:email repo
```

The `repo` scope is needed to clone private repositories later.

**`GET /auth/github/callback`** — receives the one-time `?code=` from GitHub, runs 6 steps:
1. Exchange code → access token (POST to `github.com/login/oauth/access_token`)
2. Fetch user profile (GET `api.github.com/user`)
3. Fetch email if private (GET `api.github.com/user/emails`, find `primary: true, verified: true`)
4. Upsert user in database (create if new, update token if returning)
5. Sign a JWT with `{ id, email }`, expires in 7 days
6. Redirect to `FRONTEND_URL/auth/callback?token=<jwt>`

**`GET /auth/me`** — protected by `requireAuth` middleware, returns the current user's profile from the database (never returns `githubToken`).

---

### Project routes — `routes/projects.js`

All routes use Prisma and require JWT auth. Users can only see and modify their own projects (every query includes `userId: req.user.id`).

**`GET /api/projects`** — fetches all projects for the current user. Includes the most recent deployment via Prisma's `include`:
```js
include: {
  deployments: { orderBy: { createdAt: 'desc' }, take: 1 }
}
```

**`GET /api/projects/:id`** — fetches one project with all deployments and env variables.

**`POST /api/projects`** — creates a project. Required fields: `name`, `repoUrl`, `subdomain`. Catches Prisma error code `P2002` (unique constraint violation) and returns a human-readable `409` instead of a raw database error.

**`DELETE /api/projects/:id`** — deletes the project. Because the schema has `onDelete: Cascade` on the `Project → Deployment` and `Project → EnvVariable` relations, Postgres automatically deletes all related records.

**`POST /api/projects/:id/deploy`** — manual deploy without pushing code. Useful for re-deploying after changing env vars. Steps:
1. Verify the project belongs to the requesting user
2. Parse `owner/repo` from the repo URL string
3. Call `GET https://api.github.com/repos/<owner>/<repo>/commits/<branch>` to get the latest commit hash and message
4. Create a `Deployment` record with status `QUEUED`
5. Push a build job to SQS (identical structure to the webhook handler)
6. Return `202 Accepted` — the build is queued, not done

---

### Deployment routes — `routes/deployments.js`

These routes still use in-memory storage — they are skeletons for the next step:

- `GET /api/deployments` — list all (filter by `?projectId=`)
- `GET /api/deployments/:id` — get one
- `POST /api/deployments` — trigger manually, returns `202 Accepted`

---

### SQS service — `services/sqs.js`

```js
const sqs = new SQSClient({ region: process.env.AWS_REGION });

async function sendBuildJob(jobData) {
  await sqs.send(new SendMessageCommand({
    QueueUrl:               process.env.SQS_QUEUE_URL,
    MessageBody:            JSON.stringify(jobData),
    MessageGroupId:         jobData.projectId,    // FIFO: one build at a time per project
    MessageDeduplicationId: `${jobData.projectId}-${jobData.commitHash}`,  // no duplicate builds
  }));
}
```

**Why `MessageGroupId`?** With a FIFO SQS queue, messages with the same `MessageGroupId` are processed in order, one at a time. Setting it to `projectId` means if two commits are pushed in quick succession, the second build won't start until the first finishes. This prevents race conditions when both builds try to set `isActive = true`.

**Why `MessageDeduplicationId`?** GitHub sometimes fires the same webhook twice (network retries, etc.). The deduplication ID prevents the same commit from being built twice. SQS silently drops duplicate messages within a 5-minute window.

> **Note:** `MessageGroupId` and `MessageDeduplicationId` only work on FIFO queues. Your SQS queue URL must end in `.fifo`. If you're using a standard queue, remove both fields.

---

### Auth middleware — `middleware/auth.js`

```js
function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization; // "Bearer eyJhbGci..."
  const token = authHeader.split(' ')[1];
  const decoded = jwt.verify(token, process.env.JWT_SECRET); // throws if invalid/expired
  req.user = { id: decoded.id, email: decoded.email };
  next();
}
```

`jwt.verify()` throws if:
- The token signature doesn't match `JWT_SECRET` (tampered token)
- The token is expired (`expiresIn: '7d'` has passed)
- The token is malformed

The catch block returns `401` so the route handler never runs.

---

### Error handler — `middleware/errorHandler.js`

```js
function errorHandler(err, req, res, next) { ... }
```

Express recognises this as an error handler because it has **4 arguments**. It only runs when a route calls `next(err)`.

In development: returns the real `err.message` and `err.stack` so you can debug.  
In production: returns `"Internal server error"` — never leak internal details.

---

### Prisma singleton — `lib/prisma.js`

```js
if (!global.prisma) {
  global.prisma = new PrismaClient({ log: ['query'] });
}
prisma = global.prisma;
```

Each `PrismaClient` holds a connection pool (default: up to 10 connections). Creating a new one per request would exhaust the database's connection limit. The `global` trick survives nodemon hot-reloads in development — without it, every file save creates a new pool of 10 connections and leaks the old one.

---

## 6. Database — Prisma + Neon PostgreSQL

### What is Prisma?

Prisma is an ORM. You define tables in `schema.prisma` and Prisma generates a client with methods like `prisma.user.findUnique()` instead of writing raw SQL.

### What is Neon?

Neon is serverless PostgreSQL. The database sleeps when idle and wakes on the first query. Free tier available. In production this would be replaced with AWS RDS PostgreSQL in the same VPC as the ECS tasks (for network proximity and no egress costs).

The Neon connection string requires `?sslmode=require&channel_binding=require` — standard SSL for hosted Postgres.

### Schema models

#### `User`

```prisma
model User {
  id          String    @id @default(uuid())
  email       String    @unique
  name        String
  githubId    String    @unique   // never changes even if username changes
  githubToken String              // TODO: encrypt with AES-256
  avatarUrl   String?             // nullable — some users have no avatar
  createdAt   DateTime  @default(now())
  updatedAt   DateTime  @updatedAt
  projects    Project[]
}
```

**Why `githubId` as the lookup key?** GitHub usernames are mutable. User IDs are immutable. We always identify returning users by ID.

#### `Project`

```prisma
model Project {
  id           String   @id @default(uuid())
  name         String
  repoUrl      String
  branch       String   @default("main")
  buildCommand String   @default("npm run build")
  outputDir    String   @default("dist")   // what to upload to S3 after building
  subdomain    String   @unique            // "my-app" → my-app.myvercel.dev
  userId       String
  user         User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  deployments  Deployment[]
  envVariables EnvVariable[]
}
```

**`onDelete: Cascade`** — deleting a user deletes all their projects; deleting a project deletes all its deployments and env vars. Without this, Postgres throws a foreign key constraint error.

**`subdomain @unique`** — enforced at the database level. Even if two API requests race to create the same subdomain, only one succeeds.

#### `Deployment`

```prisma
model Deployment {
  id            String           @id @default(uuid())
  projectId     String
  commitHash    String
  commitMessage String?
  status        DeploymentStatus @default(QUEUED)
  s3Path        String?          // null until upload succeeds
  buildLogs     String?  @db.Text  // TEXT = unlimited length in Postgres
  buildDuration Int?             // seconds, set when build finishes
  isActive      Boolean @default(false)  // true = this is the live deployment
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
}

enum DeploymentStatus {
  QUEUED    // job is in SQS
  BUILDING  // Fargate task is running
  READY     // build succeeded, files are in S3, site is live
  FAILED    // build exited non-zero
}
```

**`@db.Text`** — Prisma maps `String` to `VARCHAR` by default on some databases, which has a length limit. Build logs can be tens of thousands of lines, so we explicitly use Postgres's unbounded `TEXT` type.

**`isActive`** — when a new deployment goes `READY`, the builder sets all other deployments for that project to `isActive = false` and the new one to `true`. Nginx reads the `isActive` deployment to know which S3 path to proxy.

#### `EnvVariable`

```prisma
model EnvVariable {
  id        String   @id @default(uuid())
  key       String
  value     String   // TODO: encrypt with AWS KMS
  projectId String
  project   Project  @relation(...)
  @@unique([key, projectId])   // can't have two DATABASE_URL vars on one project
}
```

**`@@unique([key, projectId])`** — composite unique constraint. Two different projects can each have `DATABASE_URL`, but one project can't have it twice. Enforced at the database level.

### Prisma commands

```bash
# (run from apps/api/)

# Apply schema to the database without creating migration files
# Good for early development when you're still changing the schema often
npx prisma db push

# Create a timestamped migration file and apply it
# Use this once the schema is stable — gives you a history of changes
npx prisma migrate dev --name "describe-what-changed"

# Open a visual database browser at localhost:5555
npx prisma studio

# Run the seed script (configured in package.json under "prisma": { "seed": ... })
npx prisma db seed

# Regenerate the Prisma Client after any schema change
npx prisma generate
```

### Seed data

`prisma/seed.js` creates realistic dummy data for local development so you don't need to click through OAuth and create projects manually:

- **1 user**: Alice Johnson, `alice@example.com`
- **2 projects**: `alice-portfolio` (Next.js, outputs to `/out`) and `react-todo-app` (Vite, outputs to `/dist`)
- **4 deployments** (2 per project):
  - 1 `FAILED` build — shows what a broken deployment looks like in the UI
  - 1 `READY` build with `isActive: true` — the live deployment
- **3 env variables** across both projects

Uses `upsert` and `skipDuplicates: true` so running the seed multiple times never creates duplicate records.

---

## 7. GitHub OAuth Flow

OAuth is how "Login with GitHub" works without us handling passwords. Here's exactly what happens:

```
Browser                API (port 3001)             GitHub
  │                         │                         │
  │── GET /auth/github ─────▶│                         │
  │                         │── redirect ─────────────▶│
  │◀────────────────────────────────── redirect to us ─│
  │                         │                         │
  │   (GitHub shows: "vercel-clone wants access to...")│
  │                         │                         │
  │── user clicks Authorize ─────────────────────────▶│
  │◀──────── GitHub redirects: /auth/github/callback?code=xyz ─│
  │                         │                         │
  │                         │── POST: swap code ──────▶│
  │                         │◀──── access_token ───────│
  │                         │                         │
  │                         │── GET /user ────────────▶│
  │                         │◀──── profile + email ────│
  │                         │                         │
  │                         │── upsert user in DB      │
  │                         │── sign JWT               │
  │                         │                         │
  │◀── redirect: /auth/callback?token=eyJhbG... ───────│
```

### Why `upsert` instead of `create`?

The same OAuth flow handles both first-time signup and returning logins. `upsert` checks if a user with that `githubId` already exists — if yes, update their profile (the token might have refreshed); if no, create a new account. One code path for both cases.

### Why fetch emails separately?

Some GitHub users set their email to "private". When they do, `GET /user` returns `email: null`. We call `GET /user/emails` to get the full list and find the one marked `primary: true` and `verified: true`. We reject users with no verified email — we can't contact them and can't identify them reliably.

### Why redirect with token in the URL?

After the callback, we need to get the JWT from the server to the browser. The cleanest way for a SPA is to redirect to the frontend with the token in the query string: `http://localhost:3000/auth/callback?token=eyJhbGci...`. The frontend's `/auth/callback` page reads it and saves it to `localStorage`, then redirects to the home page.

---

## 8. JWT Authentication

### What is a JWT?

```
eyJhbGciOiJIUzI1NiJ9.eyJpZCI6IjEyMyJ9.SflKxwRJSMeKKF2QT4fwpMeJf
      header                payload            signature
  (base64 encoded)       (base64 encoded)    (HMAC-SHA256)
```

The header and payload are just base64 — anyone can decode them. Never put secrets in the payload.

The **signature** is `HMAC-SHA256(header + "." + payload, JWT_SECRET)`. Only code that knows `JWT_SECRET` can create a valid signature. When we verify a token, we recompute the signature and check it matches. A tampered payload produces a different signature → verification fails → `401`.

### What we put in the payload

```js
jwt.sign(
  { id: user.id, email: user.email },
  process.env.JWT_SECRET,
  { expiresIn: '7d' }
)
```

Just `id` and `email`. The `id` is what we use to look up the full user in the database. We don't store the user object in the JWT because it would become stale if the user updates their profile.

### How `requireAuth` works

```js
function requireAuth(req, res, next) {
  const token = req.headers.authorization.split(' ')[1]; // "Bearer <token>"
  const decoded = jwt.verify(token, process.env.JWT_SECRET);
  req.user = { id: decoded.id, email: decoded.email };
  next(); // passes control to the actual route handler
}
```

Used as a route-level middleware:
```js
router.get('/', requireAuth, async (req, res) => {
  // req.user is available — it's the authenticated user
  const projects = await prisma.project.findMany({ where: { userId: req.user.id } });
});
```

---

## 9. GitHub Webhook Pipeline

### Signature verification

When you create a GitHub webhook, you set a secret string. GitHub uses that secret to sign every webhook payload with HMAC-SHA256 and puts the result in the `X-Hub-Signature-256` header.

```
X-Hub-Signature-256: sha256=a4d3f2e8b1c9...
```

Our verification:
```js
const expected = 'sha256=' + crypto
  .createHmac('sha256', process.env.GITHUB_WEBHOOK_SECRET)
  .update(req.body)   // raw Buffer — must NOT be parsed JSON
  .digest('hex');

crypto.timingSafeEqual(Buffer.from(incoming), Buffer.from(expected));
```

**Why `timingSafeEqual` instead of `===`?**

A regular string comparison stops at the first character mismatch. An attacker can send thousands of slightly different payloads and measure the response time to figure out how many characters of the signature are correct. `timingSafeEqual` always iterates through the full string regardless of where it differs, so no timing information leaks.

### Full webhook flow

```
GitHub push event
    │
    ▼ POST /webhook/github
1. Verify X-Hub-Signature-256 header        → 401 if invalid
2. Check X-Github-Event == "push"           → 200 "ignored" for other events
3. Parse raw body: repoUrl, branch, commitHash, commitMessage
4. prisma.project.findFirst({ repoUrl, branch }) → 200 "no matching project" if none
5. prisma.envVariable.findMany({ projectId })    → env vars for the .env file
6. prisma.user.findUnique({ id: project.userId }) → get GitHub token
7. prisma.deployment.create({ status: 'QUEUED' })
8. sendBuildJob({ deploymentId, repoUrl, branch, commitHash, envVars, githubToken })
9. return 200 { message: "build queued", deploymentId }
```

### Manual deploy endpoint

`POST /api/projects/:id/deploy` lets users trigger a deployment without pushing code. Useful for:
- First deploy after connecting a repo
- Re-deploying after changing environment variables
- Debugging a build failure

The flow is identical to the webhook handler, except step 3 calls the GitHub API to get the latest commit:

```js
GET https://api.github.com/repos/<owner>/<repo>/commits/<branch>
Authorization: Bearer <githubToken>
→ Returns: { sha, commit: { message } }
```

The owner and repo name are parsed from the `repoUrl` string by splitting on `/`.

---

## 10. The Builder Worker — ECS Fargate

**Location:** `apps/builder/`  
**Package name:** `@vercel-clone/builder`

This is a long-running Node.js process that runs inside an ECS Fargate container. It doesn't serve HTTP requests — it just polls SQS in a loop and runs builds.

### SQS polling loop — `src/index.js`

```
start
  │
  ▼
while (true)
  │
  ├── ReceiveMessageCommand (WaitTimeSeconds: 20)
  │         │
  │         ├── no messages → continue (poll again immediately)
  │         │
  │         └── got a message
  │                   │
  │                   ▼
  │              parse JSON body
  │                   │
  │                   ▼
  │              runBuild(jobData)  ← never throws
  │                   │
  │                   ▼
  │              DeleteMessageCommand
  │
  └── (loop)
```

**Why `WaitTimeSeconds: 20` (long polling)?**

Short polling (WaitTimeSeconds: 0) returns immediately even if the queue is empty. If you poll 24/7, that's 86,400 API calls per day for nothing. Long polling holds the connection open for up to 20 seconds waiting for a message. If a message arrives at second 3, you get it at second 3. If nothing arrives, SQS returns after 20 seconds and you poll again. This reduces API calls by ~95% when the queue is mostly empty.

**Why delete the message AFTER the build?**

SQS uses a "visibility timeout" — when a message is received, it becomes invisible to other workers for a set time (default 30 seconds). If we crash mid-build and never delete the message, SQS makes it visible again after the timeout and another worker retries it.

If we deleted before building and then crashed, the message would be gone and the build would never happen.

We delete after the build (success or failure) because we want "try once, mark as FAILED on error" — not automatic SQS retries.

**Why does the worker catch all errors from `runBuild`?**

One bad repository (invalid git URL, broken build script, etc.) should not kill the worker. The worker catches the error, marks the deployment `FAILED`, cleans up temp files, and keeps polling. If `runBuild` threw and crashed the process, ECS would restart the container but any builds in-progress would be lost.

---

### Build pipeline — `src/build.js`

`runBuild(jobData)` executes seven steps in sequence. Any step can throw — the outer catch handles it.

#### Step 1 — Update status to `BUILDING`

```js
await db.query(
  'UPDATE "Deployment" SET status = $1, "updatedAt" = NOW() WHERE id = $2',
  ['BUILDING', deploymentId]
);
```

The builder uses raw SQL (`pg` package) instead of Prisma. This keeps the builder lightweight — no schema files, no `prisma generate` step, just `npm install` and run. The queries are simple enough that raw SQL is easy to read.

#### Step 2 — Create temp directory

```js
fs.mkdirSync(`/tmp/builds/${deploymentId}`, { recursive: true });
```

Each build gets its own isolated directory under `/tmp/builds/`. Using the deployment ID as the folder name prevents two concurrent builds from interfering with each other.

#### Step 3 — Clone the repository

```js
// For private repos, inject the token into the URL:
// https://github.com/user/repo → https://<token>@github.com/user/repo
const cloneUrl = githubToken
  ? repoUrl.replace('https://', `https://${githubToken}@`)
  : repoUrl;

execSync(`git clone --depth 1 --branch ${branch} ${cloneUrl} .`, {
  cwd: buildDir,
  encoding: 'utf8',
  stdio: 'pipe',
});
```

**`--depth 1`** — only clones the latest commit, not the full git history. For a repo with 5 years of history, this can reduce clone time from 30 seconds to 2 seconds.

**Token injection into the URL** — the simplest way to authenticate git over HTTPS. Git understands `https://<token>@github.com`. The alternative (SSH keys) would require managing key files inside the container.

**`stdio: 'pipe'`** — captures stdout/stderr instead of printing directly to the container's console. We save this output to `buildLogs` in the database so users can see what went wrong.

#### Step 4 — Write `.env` file

```js
const envContent = envVars.map(v => `${v.key}=${v.value}`).join('\n');
fs.writeFileSync(path.join(buildDir, '.env'), envContent);
```

The builder received env vars in the SQS message (the API fetched them from the database before sending the job). We write them to a `.env` file at the project root so the build process can read them. Most build tools (Vite, Next.js, Create React App) automatically read `.env`.

#### Step 5 — Install dependencies

```js
const hasLockFile = fs.existsSync(path.join(buildDir, 'package-lock.json'));
const installCmd = hasLockFile ? 'npm ci' : 'npm install';
execSync(installCmd, { cwd: buildDir, ... });
```

**`npm ci` vs `npm install`:**

`npm ci` installs exactly what's in `package-lock.json` — no version resolution, no lock file updates. It's faster (skips the resolution step), more reliable (same result every time), and correct for CI/CD (you want to build what was tested locally).

`npm install` falls back for repos with no lock file (which shouldn't happen but occasionally does).

#### Step 6 — Run the build command

```js
execSync(project.buildCommand, { cwd: buildDir, ... });
```

`buildCommand` comes from the Project record in the database (default: `npm run build`). The user can configure it per-project. Output is captured and saved to `buildLogs`.

**`execSync` vs `spawn`:**

`execSync` is synchronous and simpler — it blocks until the command finishes and returns the output as a string. `spawn` is async and streams output. For a junior-dev-readable codebase, `execSync` is the right choice. The downside is that if the build hangs, the whole Node process hangs — but we set a 10-minute timeout to guard against that.

#### Step 7 — Upload to S3

```js
const outputPath = path.join(buildDir, outputDir); // e.g. /tmp/builds/abc/dist
const s3Prefix   = `deployments/${projectId}/${deploymentId}/`;
const fileCount  = await uploadDirectory(outputPath, s3Prefix);
```

If `outputDir` doesn't exist after the build, we throw a helpful error explaining which directory the user should check in their project settings.

**After upload — mark `READY` and set as active:**

```js
// Mark as READY with logs, duration, and S3 path
await db.query(`UPDATE "Deployment" SET status='READY', s3Path=$1, buildLogs=$2, buildDuration=$3 WHERE id=$4`, [...]);

// Deactivate all other deployments for this project
await db.query(`UPDATE "Deployment" SET "isActive"=false WHERE "projectId"=$1`, [projectId]);

// Activate this deployment
await db.query(`UPDATE "Deployment" SET "isActive"=true WHERE id=$1`, [deploymentId]);
```

The two-step activate (deactivate all, then activate one) ensures there's always exactly one active deployment. If we only "activate new one" without deactivating old ones, we'd accumulate multiple `isActive: true` deployments and nginx wouldn't know which S3 path to use.

**Cleanup:**

```js
execSync(`rm -rf ${buildDir}`);
```

The `/tmp` filesystem on a Fargate task is typically 20GB but shared across everything running on that task. Without cleanup, after ~10 builds the disk fills up and all subsequent builds fail.

**On failure:**

```js
} catch (err) {
  logs.push(`BUILD FAILED: ${err.message}`);
  await db.query(`UPDATE "Deployment" SET status='FAILED', buildLogs=$1 WHERE id=$2`, [logs.join('\n'), deploymentId]);
  cleanup(buildDir);
  // do NOT re-throw — worker continues polling
}
```

---

### S3 uploader — `src/s3.js`

`uploadDirectory(localPath, s3Prefix)` recursively walks the build output directory and uploads every file to S3.

**Recursive directory walk:**

```js
function getAllFiles(dirPath) {
  const results = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...getAllFiles(fullPath)); // recurse
    } else {
      results.push(fullPath);
    }
  }
  return results;
}
```

**Content-Type mapping:**

```js
const CONTENT_TYPES = {
  '.html': 'text/html',
  '.css':  'text/css',
  '.js':   'application/javascript',
  '.json': 'application/json',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.svg':  'image/svg+xml',
  '.ico':  'image/x-icon',
  // ... more
};
```

S3 uses the `Content-Type` header to tell browsers how to handle each file. Without the right Content-Type, browsers download HTML files instead of rendering them, or treat JS files as plain text and refuse to execute them.

**S3 key construction:**

```js
const relativePath = path.relative(localPath, filePath);
// /tmp/builds/abc/dist/assets/main.js → assets/main.js

const s3Key = s3Prefix + relativePath.split(path.sep).join('/');
// deployments/proj-id/deploy-id/assets/main.js
```

`path.sep` is `\` on Windows and `/` on Linux. S3 keys always use `/`. The replace handles both.

---

### Dockerfile

```dockerfile
FROM node:18-alpine
RUN apk add --no-cache git
WORKDIR /app
COPY package.json .
RUN npm install --production
COPY src/ ./src/
CMD ["node", "src/index.js"]
```

**Layer caching trick:** `COPY package.json` and `RUN npm install` run before `COPY src/`. Docker caches each layer. If you only change source files (not `package.json`), Docker reuses the cached `npm install` layer and skips it. Without this order, any source file change would trigger a full `npm install` on every build — slow and wasteful.

**`node:18-alpine`** — Alpine Linux is ~5MB vs Debian's ~120MB. The full Node image is ~950MB; Alpine is ~180MB. Smaller images pull faster in ECS (faster cold starts), use less ECR storage, and have fewer packages that could have security vulnerabilities.

**`--production`** — skips `devDependencies` (nodemon, etc.) in the container. The builder doesn't need hot-reload.

---

## 11. The Dashboard App — Next.js Frontend

**Location:** `apps/dashboard/`  
**Port:** 3000  
**Framework:** Next.js 15, React 19, App Router

### `next.config.js`

```js
const nextConfig = {
  images: {
    domains: ['avatars.githubusercontent.com'],
  },
};
```

Next.js blocks external images by default. We allow GitHub's avatar CDN so user profile pictures display correctly.

### `src/app/layout.js` — Root layout

Wraps every page. Contains the nav bar. In App Router, `layout.js` persists across page navigations — the nav doesn't re-render or flash when you move between pages.

### `src/app/page.js` — Home page

Renders the project list. Uses `useProjects` hook for data fetching. Explicitly handles three states: loading, error, and empty — never shows a blank screen.

### `src/app/auth/callback/page.js` — OAuth landing

This is where GitHub redirects after login. The URL looks like `/auth/callback?token=eyJhbGci...`.

```js
// Must be wrapped in <Suspense> because useSearchParams() reads from the URL
// which is only available in the browser, not during Next.js server-side rendering
<Suspense fallback={<p>Loading...</p>}>
  <CallbackHandler />
</Suspense>
```

`CallbackHandler` reads the `token` query param, saves it to `localStorage`, and redirects to `/`.

**Why `<Suspense>`?** Next.js 14+ requires any component that uses `useSearchParams()` to be wrapped in `<Suspense>`. Without it, the build fails with a prerender error. This is because the query string is a browser-only concept — it doesn't exist during server-side rendering.

### `src/hooks/useProjects.js`

Custom hook pattern: fetch logic lives in the hook, render logic lives in the component. Three things returned: `{ projects, loading, error }`. The component decides what to show for each state — the hook doesn't make UI decisions.

### `src/lib/api.js`

All API calls go through one `apiClient` object. Two advantages:
1. `BASE_URL` is defined once — if it changes (staging, production), one edit
2. Auth headers can be added once — currently open, but when we read from `localStorage`, we add it here and every call gets it automatically

---

## 12. Shared Package

**Location:** `packages/shared/`  
**Package name:** `@vercel-clone/shared`

### `src/constants.js`

```js
const DEPLOYMENT_STATUS = {
  QUEUED:   'queued',
  BUILDING: 'building',
  READY:    'ready',
  FAILED:   'failed',
};
const AWS_REGION       = 'ap-south-1';
const DEPLOYMENT_DOMAIN = 'myvercel.dev';
```

Both the API (which writes statuses) and the dashboard (which reads and displays them) import from here. If you add a new status or rename one, you change it in one place.

### `src/types.js`

JSDoc comments that document the shape of each object. Not TypeScript — no compiler enforcement — but editors (VS Code, WebStorm) read JSDoc and show autocomplete and hover documentation. Useful for a junior dev to understand what shape of data to expect.

---

## 13. Infrastructure Files

### `infra/nginx/nginx.conf.template`

Template for the nginx configuration on the EC2 instance. Has a `{{SERVER_BLOCKS}}` placeholder:

```nginx
http {
  server { listen 80 default_server; return 404; }  # catch-all for unknown subdomains
  {{SERVER_BLOCKS}}  # ← replaced by generate-config.js with one block per deployment
}
```

### `infra/nginx/generate-config.js`

Runs on the EC2 instance. Called after each successful deployment and every 5 minutes by cron.

1. Calls `GET /api/deployments?status=READY` to get all active deployments
2. Generates one `server { }` block per project, pointing the subdomain at S3:
   ```nginx
   server {
     listen 80;
     server_name alice-portfolio.myvercel.dev;
     location / {
       proxy_pass https://<s3-path>.s3.amazonaws.com;
     }
   }
   ```
3. Writes to `/etc/nginx/nginx.conf`
4. Runs `nginx -s reload` — sends `SIGHUP` to the master process

**`nginx -s reload` vs restart:** A reload tells nginx to re-read its config while keeping existing connections alive. Workers finish serving their current requests before adopting the new config. A restart would drop all active connections.

### `infra/scripts/setup.sh`

One-time EC2 bootstrap: installs Node 20, nginx, git, registers the cron job, starts nginx. Run once after launching a fresh EC2 instance.

### `infra/docker/builder/Dockerfile` (original reference)

This is the original Dockerfile from the initial scaffolding — used `node:20-alpine` and installed `awscli`. The actual working builder Dockerfile is now at `apps/builder/Dockerfile`.

---

## 14. All API Endpoints

| Method | Path | Auth | Status | Description |
|--------|------|------|--------|-------------|
| `GET` | `/health` | None | ✅ Done | Health check for load balancer |
| `GET` | `/auth/github` | None | ✅ Done | Redirect to GitHub OAuth |
| `GET` | `/auth/github/callback` | None | ✅ Done | OAuth callback — upsert user, issue JWT |
| `GET` | `/auth/me` | JWT | ✅ Done | Get current user's profile |
| `GET` | `/api/projects` | JWT | ✅ Done | List user's projects with latest deployment |
| `GET` | `/api/projects/:id` | JWT | ✅ Done | Get one project with all deployments + env vars |
| `POST` | `/api/projects` | JWT | ✅ Done | Create a project |
| `DELETE` | `/api/projects/:id` | JWT | ✅ Done | Delete project (cascades to deployments + env vars) |
| `POST` | `/api/projects/:id/deploy` | JWT | ✅ Done | Manually trigger a deployment |
| `GET` | `/api/deployments` | None | ⚠️ Skeleton | List deployments (in-memory, needs Prisma) |
| `GET` | `/api/deployments/:id` | None | ⚠️ Skeleton | Get one deployment (in-memory) |
| `POST` | `/api/deployments` | None | ⚠️ Skeleton | Trigger deployment (in-memory) |
| `POST` | `/webhook/github` | HMAC | ✅ Done | GitHub push webhook — full pipeline |

---

## 15. Environment Variables Reference

### `apps/api/.env`

| Variable | Where it comes from | Purpose |
|---|---|---|
| `PORT` | You set it | Express listen port (default 3001) |
| `NODE_ENV` | You set it | `development` or `production` — controls error verbosity |
| `DATABASE_URL` | Neon dashboard | Prisma + pg connection string |
| `GITHUB_CLIENT_ID` | GitHub → Settings → Developer settings → OAuth Apps | Identifies our app in OAuth URLs |
| `GITHUB_CLIENT_SECRET` | Same OAuth App | Proves we own the app when exchanging the code |
| `GITHUB_CALLBACK_URL` | You set it | Must match the callback URL in the GitHub OAuth App settings |
| `JWT_SECRET` | You generate it | Signs JWT tokens. Generate: `node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"` |
| `FRONTEND_URL` | You set it | Where to redirect after OAuth (`http://localhost:3000` locally) |
| `AWS_REGION` | AWS | Region for SQS and S3 (`ap-south-1`) |
| `AWS_ACCESS_KEY_ID` | AWS IAM | SQS + S3 access (use IAM role in production) |
| `AWS_SECRET_ACCESS_KEY` | AWS IAM | SQS + S3 access (use IAM role in production) |
| `SQS_QUEUE_URL` | AWS SQS console | Full URL of the build job queue (must end in `.fifo` for FIFO queues) |
| `S3_BUCKET_NAME` | AWS S3 console | Bucket where built files are stored |
| `GITHUB_WEBHOOK_SECRET` | You generate it | Signs webhook payloads — set the same string in GitHub webhook settings |

### `apps/builder/.env` (for local testing only — in production, use ECS task environment)

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Same Neon/RDS connection string — builder updates deployment status |
| `AWS_REGION` | For SQS (receive/delete) and S3 (upload) |
| `AWS_ACCESS_KEY_ID` | Same credentials (use ECS task IAM role in production) |
| `AWS_SECRET_ACCESS_KEY` | Same credentials |
| `SQS_QUEUE_URL` | Queue to poll for build jobs |
| `S3_BUCKET_NAME` | Bucket to upload build output |

### `apps/dashboard/.env.local`

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_API_URL` | API base URL (`http://localhost:3001` locally) |
| `NEXT_PUBLIC_APP_DOMAIN` | Deployment domain (`myvercel.dev`) |

---

## 16. How to Run Locally

### Prerequisites

- Node.js 20+, npm 9+
- A [Neon](https://neon.tech) account (or local PostgreSQL)
- A [GitHub OAuth App](https://github.com/settings/developers)
- (Optional) AWS account with SQS queue and S3 bucket to test full build pipeline

### One-time setup

```bash
# 1. Install all workspace dependencies from the root
cd vercel-clone
npm install

# 2. Set up API environment
cp apps/api/.env.example apps/api/.env
# Fill in: DATABASE_URL, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, JWT_SECRET

# 3. Push schema to your database
cd apps/api
npx prisma db push

# 4. Seed with dummy data
npx prisma db seed

# 5. (Optional) inspect the database
npx prisma studio
```

### Create a GitHub OAuth App

1. [github.com/settings/developers](https://github.com/settings/developers) → New OAuth App
2. Homepage URL: `http://localhost:3000`
3. Authorization callback URL: `http://localhost:3001/auth/github/callback`
4. Copy Client ID and Client Secret into `apps/api/.env`

### Running the apps

```bash
# Run API + dashboard together
cd vercel-clone
npm run dev

# Or separately
npm run dev:api        # Express on :3001
npm run dev:dashboard  # Next.js on :3000
```

### Testing the API with curl

```bash
# Health check
curl http://localhost:3001/health

# Start GitHub OAuth (open in browser — redirects to GitHub)
open http://localhost:3001/auth/github

# After logging in, use the JWT token from localStorage:
TOKEN="paste-your-jwt-here"

# Get your profile
curl http://localhost:3001/auth/me -H "Authorization: Bearer $TOKEN"

# Create a project
curl -X POST http://localhost:3001/api/projects \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"test-app","repoUrl":"https://github.com/user/repo","subdomain":"test-app"}'

# Manually trigger a deploy
curl -X POST http://localhost:3001/api/projects/<id>/deploy \
  -H "Authorization: Bearer $TOKEN"

# Simulate a GitHub webhook (no real signature verification in dev if secret not set)
curl -X POST http://localhost:3001/webhook/github \
  -H "Content-Type: application/json" \
  -H "X-Github-Event: push" \
  -d '{"ref":"refs/heads/main","repository":{"clone_url":"https://github.com/user/repo"},"head_commit":{"id":"abc123","message":"test commit"}}'
```

### Running the builder locally

```bash
cd apps/builder
cp ../../apps/api/.env .env   # reuse the same env vars
# Make sure SQS_QUEUE_URL and S3_BUCKET_NAME are filled in

node src/index.js
# Starts polling SQS — will process any jobs you trigger via the API
```

---

## 17. What to Build Next

### Priority 1 — Complete the core flow

- [ ] **Wire Prisma into `routes/deployments.js`** — it still uses in-memory arrays. Replace with `prisma.deployment.findMany()`.
- [ ] **Add `requireAuth` to deployment routes** — currently unprotected.
- [ ] **Trigger nginx regeneration from the builder** — after a successful build, `build.js` has a `TODO` comment where it should call the EC2 config generator so the new deployment goes live immediately instead of waiting 5 minutes for the cron.
- [ ] **Env variable management endpoints** — `POST /api/projects/:id/env` and `DELETE /api/projects/:id/env/:key` so users can manage env vars from the dashboard.

### Priority 2 — Dashboard pages

- [ ] **Single project page** (`/projects/:id`) — deployment list, env var editor, project settings, manual deploy button
- [ ] **Deployment detail page** (`/projects/:id/deployments/:deploymentId`) — live build logs, status badge, S3 URL, duration
- [ ] **Add auth to `api.js`** — read token from `localStorage` and add `Authorization: Bearer` header to every API call

### Priority 3 — Security (before any real users)

- [ ] **Encrypt `githubToken`** — currently plain text in the DB. Use AES-256-GCM with a key from AWS Secrets Manager. If the DB leaks, all GitHub tokens are compromised.
- [ ] **Encrypt `EnvVariable.value`** — same problem. Use AWS KMS with a per-project encryption key so compromising one project's key doesn't expose others.
- [ ] **Rate limiting** — `express-rate-limit` on the webhook endpoint and OAuth routes to prevent abuse.
- [ ] **IAM roles instead of access keys** — in production, delete `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` and use ECS task IAM roles. The SDK picks up credentials automatically from the instance metadata service — no credentials in env vars at all.

### Priority 4 — Production infrastructure

- [ ] **Terraform or CDK** — provision VPC, RDS, SQS (.fifo) queue, S3 bucket, ECS cluster, Fargate task definitions for API and builder, EC2 instance, ACM certificate, Route 53 wildcard DNS record, and all IAM roles
- [ ] **Wildcard DNS** — `*.myvercel.dev` A record pointing at the EC2 instance's Elastic IP
- [ ] **HTTPS** — ACM certificate + nginx TLS termination, or Let's Encrypt via certbot on EC2
- [ ] **CI/CD pipeline** — GitHub Actions: on push to `main`, build and push Docker images to ECR, update ECS service to deploy the new API and builder versions
- [ ] **Log aggregation** — CloudWatch log groups for ECS tasks. Add the CloudWatch log driver to the task definition so `console.log` output is searchable and retained.
