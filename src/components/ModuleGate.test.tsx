import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { allEnabled, type ModuleId } from '@/modules/settings';

let mockEnabled = allEnabled();
vi.mock('@/hooks/useModules', () => ({
  useModules: () => ({ enabled: mockEnabled, isEnabled: (id: ModuleId) => mockEnabled[id], isPathEnabled: () => true, paymentsAllowed: true, isLoaded: true }),
}));
vi.mock('@/pages/NotFound', () => ({ default: () => <p>404</p> }));

import { ModuleGate } from './ModuleGate';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ModuleGate>
        <Routes>
          <Route path="/" element={<p>Start</p>} />
          <Route path="/blogg" element={<p>Blogg</p>} />
          <Route path="/community" element={<p>Community</p>} />
          <Route path="/gemenskap" element={<p>Gemenskap</p>} />
        </Routes>
      </ModuleGate>
    </MemoryRouter>,
  );
}

describe('ModuleGate', () => {
  beforeEach(() => { mockEnabled = allEnabled(); });

  it('lets everything through when all modules are on', () => {
    renderAt('/blogg');
    expect(screen.getByText('Blogg')).toBeInTheDocument();
  });

  it('shows 404 for a route in a disabled module, also for English aliases', () => {
    mockEnabled = { ...allEnabled(), community: false };
    renderAt('/community');
    expect(screen.getByText('404')).toBeInTheDocument();
  });

  it('does not touch routes in enabled modules or without a module', () => {
    mockEnabled = { ...allEnabled(), community: false };
    renderAt('/blogg');
    expect(screen.getByText('Blogg')).toBeInTheDocument();
  });

  it('the start page is always available', () => {
    mockEnabled = Object.fromEntries(Object.keys(allEnabled()).map((k) => [k, false])) as typeof mockEnabled;
    renderAt('/');
    expect(screen.getByText('Start')).toBeInTheDocument();
  });
});
