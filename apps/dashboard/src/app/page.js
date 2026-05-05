'use client';

import { useProjects } from '../hooks/useProjects';
import ProjectCard from '../components/ProjectCard';

// Home page - shows all the user's connected projects
export default function HomePage() {
  const { projects, loading, error } = useProjects();

  if (loading) return <p>Loading projects...</p>;
  if (error) return <p style={{ color: 'red' }}>Error: {error}</p>;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
        <h1>Projects</h1>
        <button
          style={{ padding: '8px 16px', background: '#000', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer' }}
          onClick={() => alert('TODO: open add project modal')}
        >
          Add Project
        </button>
      </div>

      {projects.length === 0 && (
        <p style={{ color: '#666' }}>No projects yet. Add one to get started.</p>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '16px' }}>
        {projects.map(project => (
          <ProjectCard key={project.id} project={project} />
        ))}
      </div>
    </div>
  );
}
