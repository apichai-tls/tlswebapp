import { NextRequest, NextResponse } from 'next/server';
import { addJobAction } from '@/actions/db';
import { resolveRequestUser, runWithSessionToken, isSimulationReadOnlyRequest, SIMULATION_READONLY_ERROR_MESSAGE } from '@/lib/server-auth';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    if (isSimulationReadOnlyRequest(request)) {
      return NextResponse.json(
        { error: SIMULATION_READONLY_ERROR_MESSAGE },
        { status: 403 }
      );
    }
    const { user, explicitCredentialsProvided } = await resolveRequestUser(request);
    if (!user) {
      return NextResponse.json(
        {
          error: explicitCredentialsProvided
            ? 'Unauthorized: Invalid or expired staff session'
            : 'Unauthorized: Valid server-verified staff session required',
        },
        { status: 401 }
      );
    }

    if (!user.isActive) {
      return NextResponse.json(
        { error: 'Forbidden: This account has been deactivated (Resigned)' },
        { status: 403 }
      );
    }

    const authHeader = request.headers.get('authorization');
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const cookieToken = request.cookies.get('tls_session')?.value || null;
    const sessionToken = bearerToken || cookieToken;

    const payload = await request.json();
    const result = await runWithSessionToken(sessionToken, () =>
      addJobAction({ ...payload, __returnErrorObject: true })
    );

    if ((result as any)?.__actionError) {
      const msg = String((result as any).error || 'เกิดข้อผิดพลาดในการสร้างงานใหม่');
      const lower = msg.toLowerCase();
      const status = lower.includes('unauthorized')
        ? 401
        : lower.includes('forbidden') || msg.includes('403')
          ? 403
          : 400;
      return NextResponse.json(result, { status });
    }

    return NextResponse.json(result);
  } catch (error: any) {
    console.error('[POST /api/jobs] Error:', error);
    return NextResponse.json(
      { __actionError: true, error: error?.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
