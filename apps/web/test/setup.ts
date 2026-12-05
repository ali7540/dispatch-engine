import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { authStore } from '../src/lib/auth-store.ts';

afterEach(() => {
  cleanup();
  authStore.clear();
});
