import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';
import type { Course } from '@/components/admin/types';

let mockAdmin = false;
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ isAdmin: mockAdmin, isInstructor: !mockAdmin, canManageCourses: true, loading: false }),
}));
// Subcomponents that fetch their own data are not what is tested here.
vi.mock('./courses/CohortsSection', () => ({ CohortsSection: () => <div>kohorter</div> }));
vi.mock('./courses/CourseDiscordSection', () => ({ CourseDiscordSection: ({ canClear }: { canClear?: boolean }) => <div>discord-sektion{canClear ? ' med rensa' : ''}</div> }));
vi.mock('@/components/admin/CourseExportImport', () => ({
  ExportCourseButton: () => <button>export</button>,
  ImportCourseButton: () => <button>import</button>,
}));
vi.mock('@/components/MediaLibrary', () => ({ MediaLibrary: () => null }));

import { CoursesTab } from './CoursesTab';
import { CourseDialog } from './courses/CourseDialog';

const course = {
  id: 'c1', title: 'Testkurs', slug: 'testkurs', description: null, cover_image_url: null, trailer_url: null,
  is_free: false, price_cents: 49900, currency: 'SEK', coaching_price_cents: 0, coaching_cal_url: '',
  is_published: false, language: 'sv', course_goal_enabled: false, created_at: '', updated_at: '',
  discord_category_id: null, discord_structure_created_at: null, modules: [], enrollment_count: 0,
} as unknown as Course;

/** Expands the course row (the arrow button first in the row). */
function expand(title: string) {
  const row = screen.getByText(title).closest('.bg-card') as HTMLElement;
  fireEvent.click(row.querySelector('button') as HTMLButtonElement);
}

function wrap(ui: React.ReactNode) {
  return render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
}

describe('course tab per role', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); });

  it('admin sees delete course and the Discord section', () => {
    mockAdmin = true;
    wrap(<CoursesTab courses={[course]} isLoading={false} />);
    expect(screen.getByTitle(i18n.t('admin:courses.delete'))).toBeInTheDocument();
    expand('Testkurs');
    expect(screen.getByText('discord-sektion med rensa')).toBeInTheDocument();
  });

  it('the instructor does not see delete course or clear Discord, but the Discord section and export', () => {
    mockAdmin = false;
    wrap(<CoursesTab courses={[course]} isLoading={false} />);
    expect(screen.queryByTitle(i18n.t('admin:courses.delete'))).toBeNull();
    expect(screen.getByText('export')).toBeInTheDocument();
    expand('Testkurs');
    expect(screen.getByText('kohorter')).toBeInTheDocument();
    expect(screen.getByText('discord-sektion')).toBeInTheDocument();
  });

  it('the instructor sees the price as text but cannot change it', () => {
    mockAdmin = false;
    wrap(<CourseDialog open onClose={() => {}} course={course} />);
    expect(screen.getByText(i18n.t('admin:instructor.priceAdminOnly'))).toBeInTheDocument();
    expect(screen.getByText('Pris: 499 SEK')).toBeInTheDocument();
    expect(screen.queryByText(i18n.t('admin:courseDialog.price'))).toBeNull();
    expect(screen.queryByText(i18n.t('admin:courseDialog.free'))).toBeNull();
  });

  it('admin can change price and the free flag', () => {
    mockAdmin = true;
    wrap(<CourseDialog open onClose={() => {}} course={course} />);
    expect(screen.getByText(i18n.t('admin:courseDialog.price'))).toBeInTheDocument();
    expect(screen.getByText(i18n.t('admin:courseDialog.free'))).toBeInTheDocument();
  });
});
