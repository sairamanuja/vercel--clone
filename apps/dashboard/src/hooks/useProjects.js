'use client';

import { useState, useEffect } from 'react';
import { apiClient } from '../lib/api';

// useProjects: fetches the project list from the API and returns loading/error state
// Putting this in a hook keeps the component clean and makes it easy to reuse
export function useProjects() {
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    async function fetchProjects() {
      try {
        const data = await apiClient.get('/projects');
        setProjects(data.projects);
      } catch (err) {
        console.log('Failed to fetch projects:', err.message);
        setError(err.message);
      } finally {
        // Always stop showing the loader, even if there was an error
        setLoading(false);
      }
    }

    fetchProjects();
  }, []); // Empty array = run once when the component mounts

  return { projects, loading, error };
}
