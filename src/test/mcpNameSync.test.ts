import { describe, expect, it } from 'vitest';
import { mcpServerName as server } from '../../supabase/functions/_shared/mcpName';
import { mcpServerName as admin } from '@/lib/mcpName';

describe('the name of the MCP connection', () => {
  it.each([
    ['https://example.com', 'example.com MCP'],
    ['https://www.example.com/', 'example.com MCP'],
    [' HTTP://Courses.Example.com/sv?x=1#y ', 'courses.example.com MCP'],
    ['www.school.test', 'school.test MCP'],
    ['http://localhost:8080', 'localhost:8080 MCP'],
    ['', 'MCP'],
    ['https://', 'MCP'],
    [undefined, 'MCP'],
    [null, 'MCP'],
  ])('%s gives %s, the same in admin and on the server', (url, name) => {
    expect(admin(url)).toBe(name);
    expect(server(url)).toBe(name);
  });
});
