import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';
import type { Course } from '@/lib/courses';

vi.mock('@/hooks/useModules', () => ({ useModules: () => ({ paymentsAllowed: true }) }));
vi.mock('@/hooks/useCurrencyPrefs', () => ({ useCurrencyPrefs: () => ({ formatPrice: () => '100 kr' }) }));

import { CourseCard } from './CourseCard';

const course = {
  id: 'c1', slug: 'open-source', title: 'Open Source Fundamentals', description: 'Learn it',
  language: 'en', is_free: true, price_cents: 0, currency: 'SEK', cover_image_url: null,
  module_count: 9, lesson_count: 37, review_count: 0, avg_rating: null,
} as unknown as Course;

const renderCard = (showLanguage?: boolean) =>
  render(<MemoryRouter><CourseCard course={course} language="sv" showLanguage={showLanguage} /></MemoryRouter>);

describe('CourseCard and the course language', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); });

  it('shows language label and lang attribute for courses in other languages', () => {
    renderCard(true);
    expect(screen.getByText('Engelska')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Open Source Fundamentals' })).toHaveAttribute('lang', 'en');
    expect(screen.getByText('Learn it')).toHaveAttribute('lang', 'en');
  });

  it('cover image alt text gets the course language', () => {
    render(
      <MemoryRouter>
        <CourseCard course={{ ...course, cover_image_url: 'https://x.test/c.jpg' } as Course} language="sv" showLanguage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('img', { name: 'Open Source Fundamentals' })).toHaveAttribute('lang', 'en');
  });

  it('shows no label by default, but marks the language of the text', () => {
    renderCard();
    expect(screen.queryByText('Engelska')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Open Source Fundamentals' })).toHaveAttribute('lang', 'en');
  });
});
