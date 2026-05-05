// seed.js — populates the database with realistic-looking dummy data
// Run with: npx prisma db seed
// Or: node prisma/seed.js
//
// This is great for:
//   - local development so you have something to look at in the dashboard
//   - testing without having to manually click through the OAuth flow

const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding database...');

  // --- Create a dummy user ---
  // In production this comes from GitHub OAuth, but for seeding we create it directly
  const alice = await prisma.user.upsert({
    where: { githubId: '7654321' },
    update: {},
    create: {
      email: 'alice@example.com',
      name: 'Alice Johnson',
      githubId: '7654321',
      githubToken: 'ghp_faketoken1234567890abcdefghijklmnop', // TODO: encrypt in production
      avatarUrl: 'https://avatars.githubusercontent.com/u/7654321',
    },
  });

  console.log('Created user:', alice.email);

  // --- Create Project 1: Portfolio site ---
  const portfolioProject = await prisma.project.upsert({
    where: { subdomain: 'alice-portfolio' },
    update: {},
    create: {
      name: 'alice-portfolio',
      repoUrl: 'https://github.com/alice/portfolio',
      branch: 'main',
      buildCommand: 'npm run build',
      outputDir: 'out',        // Next.js static export goes into /out
      subdomain: 'alice-portfolio',
      userId: alice.id,
    },
  });

  console.log('Created project:', portfolioProject.name);

  // --- Deployments for the portfolio project ---

  // An older deployment that is no longer live
  const portfolioDeploy1 = await prisma.deployment.create({
    data: {
      projectId: portfolioProject.id,
      commitHash: 'a3f9b2c',
      commitMessage: 'Initial commit - basic layout done',
      status: 'READY',
      s3Path: `builds/${portfolioProject.id}/deploy-001/`,
      buildLogs: [
        '> npm run build',
        '',
        'info  - Loaded env from .env.local',
        'info  - Using webpack build',
        '✓ Compiled successfully in 12.4s',
        '',
        'Route (pages)                   Size    First Load JS',
        '┌ ○ /                           3.2 kB        82 kB',
        '└ ○ /about                      1.4 kB        80 kB',
        '',
        '✓ Build completed in 14.2s',
      ].join('\n'),
      buildDuration: 14,
      isActive: false,
    },
  });

  // The current live deployment
  const portfolioDeploy2 = await prisma.deployment.create({
    data: {
      projectId: portfolioProject.id,
      commitHash: 'e7d1a4f',
      commitMessage: 'Add projects section and dark mode toggle',
      status: 'READY',
      s3Path: `builds/${portfolioProject.id}/deploy-002/`,
      buildLogs: [
        '> npm run build',
        '',
        'info  - Loaded env from .env.local',
        '✓ Compiled successfully in 10.1s',
        '',
        'Route (pages)                   Size    First Load JS',
        '┌ ○ /                           4.8 kB        89 kB',
        '├ ○ /about                      1.4 kB        80 kB',
        '└ ○ /projects                   2.1 kB        81 kB',
        '',
        '✓ Build completed in 11.8s',
      ].join('\n'),
      buildDuration: 12,
      isActive: true,   // this is the live deployment
    },
  });

  console.log(`Created ${2} deployments for ${portfolioProject.name}`);

  // --- Env variables for the portfolio project ---
  await prisma.envVariable.createMany({
    data: [
      {
        key: 'NEXT_PUBLIC_SITE_NAME',
        value: "Alice's Portfolio", // TODO: encrypt this
        projectId: portfolioProject.id,
      },
      {
        key: 'NEXT_PUBLIC_CONTACT_EMAIL',
        value: 'alice@example.com',
        projectId: portfolioProject.id,
      },
    ],
    skipDuplicates: true,
  });

  // --- Create Project 2: Todo app ---
  const todoProject = await prisma.project.upsert({
    where: { subdomain: 'alice-todos' },
    update: {},
    create: {
      name: 'react-todo-app',
      repoUrl: 'https://github.com/alice/react-todo-app',
      branch: 'main',
      buildCommand: 'npm run build',
      outputDir: 'dist',  // Vite outputs to /dist by default
      subdomain: 'alice-todos',
      userId: alice.id,
    },
  });

  console.log('Created project:', todoProject.name);

  // --- Deployments for the todo project ---

  // A failed build (so we can see what that looks like in the UI)
  const todoDeploy1 = await prisma.deployment.create({
    data: {
      projectId: todoProject.id,
      commitHash: 'c2b8e1d',
      commitMessage: 'Add drag-and-drop to task list',
      status: 'FAILED',
      buildLogs: [
        '> npm run build',
        '',
        'vite v4.4.5 building for production...',
        '',
        'ERROR: Cannot find module "react-beautiful-dnd"',
        'Did you mean to install it? Try: npm install react-beautiful-dnd',
        '',
        '✗ Build failed in 3.2s',
      ].join('\n'),
      buildDuration: 3,
      isActive: false,
    },
  });

  // The working live deployment
  const todoDeploy2 = await prisma.deployment.create({
    data: {
      projectId: todoProject.id,
      commitHash: 'f4a9c3b',
      commitMessage: 'Fix: install react-beautiful-dnd, drag and drop works now',
      status: 'READY',
      s3Path: `builds/${todoProject.id}/deploy-002/`,
      buildLogs: [
        '> npm run build',
        '',
        'vite v4.4.5 building for production...',
        '',
        '✓ 142 modules transformed',
        'dist/index.html                 0.45 kB',
        'dist/assets/index-a3f2c1d.css   12.3 kB',
        'dist/assets/index-b7e9f2a.js    89.4 kB │ gzip: 28.1 kB',
        '',
        '✓ Build completed in 8.7s',
      ].join('\n'),
      buildDuration: 9,
      isActive: true,
    },
  });

  console.log(`Created ${2} deployments for ${todoProject.name}`);

  // --- Env variables for the todo project ---
  await prisma.envVariable.createMany({
    data: [
      {
        key: 'VITE_API_URL',
        value: 'https://api.alice-todos.myvercel.dev',
        projectId: todoProject.id,
      },
    ],
    skipDuplicates: true,
  });

  console.log('\nSeed complete!');
  console.log('  Users: 1');
  console.log('  Projects: 2 (alice-portfolio, alice-todos)');
  console.log('  Deployments: 4 (2 per project, 1 active each)');
  console.log('  Env variables: 3');
}

main()
  .catch(err => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    // Always disconnect — otherwise the script hangs waiting for open connections
    await prisma.$disconnect();
  });
