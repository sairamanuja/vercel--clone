// All API calls go through this one file
// If the base URL ever changes (e.g. we add a staging environment), we only change it here

const BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

async function request(method, path, body = null) {
  const options = {
    method,
    headers: {
      'Content-Type': 'application/json',
    },
  };

  if (body) {
    options.body = JSON.stringify(body);
  }

  const url = `${BASE_URL}/api${path}`;
  console.log(`API ${method} ${url}`);

  const response = await fetch(url, options);

  // Parse the response body even on error - the server usually sends a message
  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || `Request failed with status ${response.status}`);
  }

  return data;
}

export const apiClient = {
  get: (path) => request('GET', path),
  post: (path, body) => request('POST', path, body),
  delete: (path) => request('DELETE', path),
};
