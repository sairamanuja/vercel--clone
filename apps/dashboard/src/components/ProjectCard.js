'use client';

// ProjectCard: shows a single project with a link to its deployments
// Kept simple - no fancy library, just inline styles for now
export default function ProjectCard({ project }) {
  return (
    <div style={{
      border: '1px solid #eee',
      borderRadius: '8px',
      padding: '20px',
      background: '#fff',
    }}>
      <h3 style={{ margin: '0 0 8px' }}>{project.name}</h3>

      <p style={{ margin: '0 0 16px', color: '#666', fontSize: '14px' }}>
        {project.repoUrl}
      </p>

      <div style={{ display: 'flex', gap: '8px' }}>
        <a
          href={`/projects/${project.id}/deployments`}
          style={{ fontSize: '14px', color: '#0070f3' }}
        >
          View Deployments →
        </a>
      </div>

      <p style={{ margin: '12px 0 0', fontSize: '12px', color: '#999' }}>
        Created {new Date(project.createdAt).toLocaleDateString()}
      </p>
    </div>
  );
}
