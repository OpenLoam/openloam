import { assertEquals } from 'jsr:@std/assert@1';
import { ACTIVE_ENROLLMENT_STATUSES, ACTIVE_ENROLLMENT_STATUSES_IN } from './enrollmentStatus.ts';

Deno.test('free, paid and invoiced (invoice purchase) count as active enrollments', () => {
  assertEquals([...ACTIVE_ENROLLMENT_STATUSES], ['free', 'paid', 'invoiced']);
  for (const s of ['pending', 'failed', 'refunded', 'removed', 'cancelled']) {
    assertEquals((ACTIVE_ENROLLMENT_STATUSES as readonly string[]).includes(s), false);
  }
});

Deno.test('the REST filter follows the same set', () => {
  assertEquals(ACTIVE_ENROLLMENT_STATUSES_IN, 'in.(free,paid,invoiced)');
});
