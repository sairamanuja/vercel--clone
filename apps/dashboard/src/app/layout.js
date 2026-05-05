import '../styles/globals.css';

export const metadata = {
  title: 'Vercel Clone - Deployment Dashboard',
  description: 'Deploy your projects like Vercel',
};

// RootLayout wraps every page - good place for nav, fonts, providers
export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <nav style={{ padding: '16px', borderBottom: '1px solid #eee', marginBottom: '24px' }}>
          <strong>🚀 Vercel Clone</strong>
        </nav>
        <main style={{ maxWidth: '1100px', margin: '0 auto', padding: '0 16px' }}>
          {children}
        </main>
      </body>
    </html>
  );
}
