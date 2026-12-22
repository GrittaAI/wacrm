import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { CoachingError } from './service';

/** A CoachingError keeps its code and status; anything else is a 500. */
export function coachingErrorResponse(err: unknown): NextResponse {
  if (err instanceof CoachingError) {
    return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  }
  return toErrorResponse(err);
}
