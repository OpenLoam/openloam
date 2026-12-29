import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';

// Existing posts: one with the same slug and title (skipped), one with a colliding slug.
const db = vi.hoisted(() => ({ noCommentTable: false }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => (table === 'blog_comment_archive' ? {
      select: () => ({ limit: async () => ({ data: [], error: db.noCommentTable ? { code: 'PGRST205', message: '' } : null }) }),
    } : {
      select: async () => ({
        data: [
          { slug: 'gammalt', title: 'Gammalt inlägg' },
          { slug: 'krock', title: 'Annan titel' },
        ],
        error: null,
      }),
    }),
  },
}));

import { BlogImportButton } from './BlogTransfer';

const WXR = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:wp="http://wordpress.org/export/1.2/">
<channel><title>Gamla bloggen</title><wp:wxr_version>1.2</wp:wxr_version>
<item><title>Gammalt inlägg</title><content:encoded><![CDATA[<p>a</p>]]></content:encoded>
<wp:post_name>gammalt</wp:post_name><wp:status>publish</wp:status><wp:post_type>post</wp:post_type></item>
<item><title>Nytt</title><content:encoded><![CDATA[<p><img src="https://old.example/wp-content/uploads/2019/05/a.jpg"></p>]]></content:encoded>
<wp:post_name>krock</wp:post_name><wp:status>private</wp:status><wp:post_type>post</wp:post_type></item>
<item><title>Om mig</title><wp:post_type>page</wp:post_type></item>
</channel></rss>`;

function renderButton() {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <BlogImportButton />
    </QueryClientProvider>,
  );
}

describe('BlogImportButton', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv');
  });

  it('shows a preview with counts and warnings before anything is saved', async () => {
    const { container } = renderButton();
    fireEvent.click(screen.getByRole('button', { name: /Importera från WordPress/ }));
    expect(screen.getByRole('button', { name: /Importera 0 inlägg/ })).toBeDisabled();

    const input = container.ownerDocument.querySelector('input[accept^=".xml"]') as HTMLInputElement;
    const file = new File([WXR], 'export.xml', { type: 'text/xml' });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(screen.getByText('1 inlägg importeras')).toBeInTheDocument());
    expect(screen.getByText(/1 inlägg finns redan/)).toBeInTheDocument();
    expect(screen.getByText(/1 sida \(t\.ex\. Om mig\)/)).toBeInTheDocument();
    expect(screen.getByText(/1 privat inlägg blir utkast/)).toBeInTheDocument();
    expect(screen.getByText(/får en ny adress/)).toBeInTheDocument();
    expect(screen.getByText(/1 bild finns inte i zippen/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Importera 1 inlägg/ })).toBeEnabled();
  });

  it('tells how many comments come along, or that the database is not ready for them', async () => {
    const xml = WXR.replace('<wp:post_name>krock', '<wp:comment><wp:comment_id>1</wp:comment_id><wp:comment_author>Greta</wp:comment_author><wp:comment_content>Hej</wp:comment_content><wp:comment_approved>1</wp:comment_approved></wp:comment><wp:comment><wp:comment_id>2</wp:comment_id><wp:comment_approved>spam</wp:comment_approved></wp:comment><wp:post_name>krock');
    for (const missing of [false, true]) {
      db.noCommentTable = missing;
      const { container, unmount } = renderButton();
      fireEvent.click(screen.getByRole('button', { name: /Importera från WordPress/ }));
      const input = container.ownerDocument.querySelector('input[accept^=".xml"]') as HTMLInputElement;
      fireEvent.change(input, { target: { files: [new File([xml], 'x.xml')] } });
      await waitFor(() => expect(screen.getByText('1 inlägg importeras')).toBeInTheDocument());
      expect(screen.getByText(/1 kommentar följer inte med/)).toBeInTheDocument();
      expect(!!screen.queryByText(/1 kommentar följer med, utan namn/)).toBe(!missing);
      expect(!!screen.queryByText(/inte uppdaterad för gamla kommentarer/)).toBe(missing);
      expect(screen.queryByText(/Greta/)).toBeNull();
      expect(screen.getByRole('button', { name: /Importera 1 inlägg/ })).toBeEnabled();
      unmount();
    }
  });

  it('names every password-protected post, and says when one is already here', async () => {
    const { container } = renderButton();
    fireEvent.click(screen.getByRole('button', { name: /Importera från WordPress/ }));
    const input = container.ownerDocument.querySelector('input[accept^=".xml"]') as HTMLInputElement;
    const items = Array.from({ length: 8 }, (_, i) => `<item><title>Hemligt ${i + 1}</title><wp:post_name>h${i + 1}</wp:post_name>
<wp:status>publish</wp:status><wp:post_password>x</wp:post_password><wp:post_type>post</wp:post_type></item>`).join('');
    fireEvent.change(input, { target: { files: [new File([WXR.replace('gammalt</wp:post_name>', '$&<wp:post_password>x</wp:post_password>').replace('</channel>', `${items}</channel>`)], 'export.xml')] } });
    const row = await screen.findByText(/8 inlägg hade lösenord i WordPress/);
    for (let i = 1; i <= 8; i++) expect(row).toHaveTextContent(`Hemligt ${i}`);
    expect(row).not.toHaveTextContent('Gammalt inlägg');
    expect(screen.getByText(/1 inlägg som hade lösenord i WordPress finns redan här/)).toHaveTextContent('Gammalt inlägg');
  });

  it('shows an error for a file with DOCTYPE', async () => {
    const { container } = renderButton();
    fireEvent.click(screen.getByRole('button', { name: /Importera från WordPress/ }));
    const input = container.ownerDocument.querySelector('input[accept^=".xml"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['<!DOCTYPE x><rss/>'], 'x.xml')] } });
    await waitFor(() => expect(screen.getByText('Ingen fil vald')).toBeInTheDocument());
    expect(screen.queryByText(/\d+ inlägg importeras/)).toBeNull();
  });
});
