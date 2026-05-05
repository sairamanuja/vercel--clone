'use client';

import { DEPLOYMENT_STATUS } from '@vercel-clone/shared';

// Maps each status to a color so it's easy to scan
const STATUS_COLORS = {
  [DEPLOYMENT_STATUS.QUEUED]: '#f0a500',
  [DEPLOYMENT_STATUS.BUILDING]: '#0070f3',
  [DEPLOYMENT_STATUS.SUCCESS]: '#00a550',
  [DEPLOYMENT_STATUS.FAILED]: '#e00',
};

// DeploymentStatus: a small colored badge showing whether a build is done, running, etc.
export default function DeploymentStatus({ status }) {
  const color = STATUS_COLORS[status] || '#999';

  return (
    <span style={{
      display: 'inline-block',
      padding: '2px 10px',
      borderRadius: '12px',
      background: color,
      color: '#fff',
      fontSize: '12px',
      fontWeight: 600,
      textTransform: 'uppercase',
    }}>
      {status}
    </span>
  );
}
