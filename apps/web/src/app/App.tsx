// Providers + router. On start we try to restore the session from the refresh cookie.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { RouterProvider } from 'react-router/dom';
import { ApiError, setOnSessionExpired } from '../lib/api-client.ts';
import { bootstrapSession } from '../lib/auth.ts';
import { createRouter } from './router.tsx';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 10_000,
        // Retrying a 4xx never helps (validation, auth, not found); retry network/5xx twice.
        retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
      },
    },
  });
}

export function App() {
  const [queryClient] = useState(makeQueryClient);
  const [router] = useState(createRouter);

  useEffect(() => {
    setOnSessionExpired(() => {
      queryClient.clear();
      void router.navigate('/login', { replace: true });
    });
    void bootstrapSession();
  }, [queryClient, router]);

  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
