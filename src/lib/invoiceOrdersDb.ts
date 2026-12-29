import { supabase } from '@/integrations/supabase/client';
import type { InvoiceKind } from '@/lib/invoiceAdmin';

/**
 * The admin's invoice list: the view invoice_orders merges service purchases and course purchases. The view does not exist in the
 * generated types, so the table name is retyped to an existing table; the result rows are typed by the caller
 * (InvoiceRow etc.). RLS applies (security_invoker): only admin sees course invoices.
 */
export function fromInvoiceOrders() {
  return supabase.from('invoice_orders' as 'service_purchases');
}

/**
 * The view's column `kind`. The view is typed as service_purchases (which lacks the column), so the name is retyped; otherwise
 * the filter type becomes too deep for TypeScript. Used to keep instructor fees out of sales.
 */
export const KIND_COLUMN = 'kind' as 'id';

/**
 * RPC name and id parameter per purchase type. All require admin (SECURITY DEFINER with an is_admin() guard).
 * The id is InvoiceRow.id. The course RPCs take the invoice's id too, although the parameter is called p_enrollment_id.
 */
export const INVOICE_RPC: Record<InvoiceKind, { sent: string; paid: string; cancel: string; idParam: string }> = {
  service: {
    sent: 'mark_service_invoice_sent', paid: 'mark_service_invoice_paid', cancel: 'cancel_service_invoice',
    idParam: 'p_purchase_id',
  },
  course: {
    sent: 'mark_course_invoice_sent', paid: 'mark_course_invoice_paid', cancel: 'cancel_course_invoice',
    idParam: 'p_enrollment_id',
  },
  instructor_fee: {
    sent: 'mark_instructor_statement_sent', paid: 'mark_instructor_statement_paid', cancel: 'cancel_instructor_statement',
    idParam: 'p_statement_id',
  },
};
