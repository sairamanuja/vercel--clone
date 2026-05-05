'use client';

import { Suspense } from 'react';
import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

// useSearchParams() reads from the URL query string (?token=...)
// Next.js 14 requires it to be inside a <Suspense> boundary because
// the query string isn't known at build time — it only exists at runtime in the browser
function CallbackHandler() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [status, setStatus] = useState('Finishing login...');

  useEffect(() => {
    const token = searchParams.get('token');

    if (!token) {
      setStatus('Login failed — no token received. Please try again.');
      return;
    }

    // Save the JWT so every future API request can include it
    localStorage.setItem('auth_token', token);

    console.log('Token saved, redirecting to dashboard...');
    setStatus('Login successful! Redirecting...');

    // Small delay so the user sees the success message before being redirected
    setTimeout(() => {
      router.push('/');
    }, 500);
  }, [searchParams, router]);

  return (
    <p style={{ fontSize: '18px', color: '#444' }}>{status}</p>
  );
}

export default function AuthCallbackPage() {
  return (
    <div style={{ textAlign: 'center', paddingTop: '80px' }}>
      {/* Suspense is required here because CallbackHandler uses useSearchParams() */}
      <Suspense fallback={<p style={{ fontSize: '18px', color: '#444' }}>Loading...</p>}>
        <CallbackHandler />
      </Suspense>
    </div>
  );
}
