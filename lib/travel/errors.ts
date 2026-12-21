import { ProviderError } from './provider';
import { TravelError } from './state';

export function travelFailure(error: unknown, action?: string) {
  if (error instanceof TravelError) return { code: error.code, message: error.message, status: error.status };
  if (error instanceof ProviderError) {
    const search = action === 'search';
    return {
      code: error.code,
      status: error.code === 'provider_access_required' ? 403 : 502,
      message: error.uncertain ? 'The provider outcome is uncertain. Check the existing operation before trying again.'
        : error.message + (search ? ' No booking was submitted.' : ''),
    };
  }
  const mutation = action === 'book' || action === 'cancel';
  return { code: 'service_unavailable', status: 503, message: mutation
    ? 'Travel service unavailable. Check the existing operation before retrying this change.'
    : 'Travel service unavailable. Refresh your trip or try again later. No booking was submitted.' };
}
