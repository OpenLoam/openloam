import type { UseQueryResult } from '@tanstack/react-query';

/**
 * Whether the last finished read of a query failed. React Query drops `isError` as soon as a query
 * that never got any data is fetched again, so what is shown because of the error would disappear
 * during every refetch. Here the failure counts until a read succeeds.
 */
export function queryFailed({ isError, data, errorUpdateCount }: Pick<UseQueryResult, 'isError' | 'data' | 'errorUpdateCount'>): boolean {
  return isError || (data === undefined && errorUpdateCount > 0);
}
