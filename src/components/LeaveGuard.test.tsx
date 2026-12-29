import { useState } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter, Link, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import '@/i18n';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { LeaveGuard } from './LeaveGuard';

function Editor() {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const { guard } = useUnsavedForm({ text });
  const navigate = useNavigate();
  return (
    <>
      <input aria-label="text" value={text} onChange={(e) => setText(e.target.value)} />
      <Link to="/other">link</Link>
      <Link to="/old">old link</Link>
      <Link to="/edit?x=1">same page</Link>
      <button onClick={() => navigate('/other')}>navigate</button>
      <button onClick={() => setOpen(true)}>open</button>
      <Dialog open={open} onOpenChange={() => guard(() => setOpen(false))}>
        <DialogContent>
          <DialogTitle>Form</DialogTitle><DialogDescription>x</DialogDescription>
          <input aria-label="inner" value={text} onChange={(e) => setText(e.target.value)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

const show = () => render(
  <BrowserRouter>
    <LeaveGuard>
      <Routes>
        <Route path="/start" element={<Link to="/edit">to the editor</Link>} />
        <Route path="/edit" element={<Editor />} />
        <Route path="/old" element={<Navigate to="/other" replace />} />
        <Route path="/other" element={<p>other page</p>} />
      </Routes>
    </LeaveGuard>
  </BrowserRouter>,
);
const question = () => screen.queryByRole('alertdialog', { name: 'Unsaved changes' });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const type = (value: string, field = 'text') => fireEvent.change(screen.getByLabelText(field), { target: { value } });

describe('LeaveGuard', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/start');
    show();
    fireEvent.click(screen.getByText('to the editor'));
  });

  it('says nothing when nothing has changed, or when it was changed back', () => {
    type('x'); type('');
    fireEvent.click(screen.getByText('link'));
    expect(question()).toBeNull();
    expect(screen.getByText('other page')).toBeInTheDocument();
  });

  it.each(['link', 'navigate'])('%s: asks, stays on "Keep editing", leaves on "Discard changes"', (way) => {
    type('x');
    fireEvent.click(screen.getByText(way));
    expect(question()).not.toBeNull();
    expect(window.location.pathname).toBe('/edit');
    expect(screen.getByRole('button', { name: 'Keep editing' })).toHaveFocus();
    press('Keep editing');
    expect(screen.getByLabelText('text')).toHaveValue('x');
    fireEvent.click(screen.getByText(way));
    press('Discard changes');
    expect(screen.getByText('other page')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/other');
  });

  it('does not ask about a link that stays on the page', () => {
    type('x');
    fireEvent.click(screen.getByText('same page'));
    expect(question()).toBeNull();
    expect(window.location.search).toBe('?x=1');
    expect(screen.getByLabelText('text')).toHaveValue('x');
  });

  it('a page that redirects: one question, and the redirect goes through', () => {
    type('x');
    fireEvent.click(screen.getByText('old link'));
    press('Discard changes');
    expect(question()).toBeNull();
    expect(screen.getByText('other page')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/other');
  });

  it('back: the address matches the page while the question is open, and after both answers', async () => {
    type('x');
    window.history.back();
    await waitFor(() => expect(question()).not.toBeNull());
    expect(window.location.pathname).toBe('/edit');
    press('Keep editing');
    expect(screen.getByLabelText('text')).toHaveValue('x');
    window.history.back();
    await waitFor(() => expect(question()).not.toBeNull());
    press('Discard changes');
    await waitFor(() => expect(screen.getByText('to the editor')).toBeInTheDocument());
    expect(window.location.pathname).toBe('/start');
    // The router's own idea of the history is intact.
    window.history.forward();
    await waitFor(() => expect(screen.getByLabelText('text')).toBeInTheDocument());
    expect(window.location.pathname).toBe('/edit');
  });

  it('Escape in a dialog asks, Escape in the question goes back to the field', async () => {
    press('open');
    type('x', 'inner');
    const field = screen.getByLabelText('inner');
    field.focus();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(question()).not.toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(question()).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Form' })).toBeInTheDocument();
    await waitFor(() => expect(field).toHaveFocus());
    fireEvent.click(screen.getByText('Close')); // the X
    press('Discard changes');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

function Tabbed() {
  const [tab, setTab] = useState('a');
  const [text, setText] = useState('');
  const { guard } = useUnsavedForm({ text });
  return (
    <Tabs value={tab} onValueChange={(next) => guard(() => setTab(next))}>
      <TabsList><TabsTrigger value="a">A</TabsTrigger><TabsTrigger value="b">B</TabsTrigger></TabsList>
      <TabsContent value="a"><input aria-label="text" value={text} onChange={(e) => setText(e.target.value)} /></TabsContent>
    </Tabs>
  );
}

it('tabs that are chosen by focus: "Keep editing" goes to the chosen tab and does not ask again', async () => {
  render(<BrowserRouter><LeaveGuard><Tabbed /></LeaveGuard></BrowserRouter>);
  type('x');
  const b = screen.getByRole('tab', { name: 'B' });
  fireEvent.mouseDown(b, { button: 0 });
  b.focus();
  expect(question()).not.toBeNull();
  press('Keep editing');
  await waitFor(() => expect(screen.getByRole('tab', { name: 'A' })).toHaveFocus());
  expect(question()).toBeNull();
});
