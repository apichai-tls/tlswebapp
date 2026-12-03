import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { resolveRequestUser } from '@/lib/server-auth';

export const dynamic = 'force-dynamic';

function toBangkokDateString(d: Date): string {
  const bkkMs = d.getTime() + 7 * 60 * 60 * 1000;
  return new Date(bkkMs).toISOString().slice(0, 10);
}

function formatBangkokTimeLabel(d: Date): string {
  const bkkMs = d.getTime() + 7 * 60 * 60 * 1000;
  return new Date(bkkMs).toISOString().slice(11, 16);
}

function safeParseDate(val: Date | string | null | undefined, fallback: Date): Date {
  if (!val) return fallback;
  const parsed = val instanceof Date ? val : new Date(val);
  return isNaN(parsed.getTime()) ? fallback : parsed;
}

/**
 * GET /api/rider/task-snapshot
 * Lightweight endpoint polled by the native Android RiderAlertService when the app is backgrounded or screen-locked.
 */
export async function GET(req: NextRequest) {
  try {
    const { user } = await resolveRequestUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized: Valid session required' }, { status: 401 });
    }
    if (!user.isActive) {
      return NextResponse.json({ error: 'Forbidden: Account is deactivated' }, { status: 403 });
    }

    const url = new URL(req.url);
    const requestedRiderId = url.searchParams.get('riderId')?.trim();
    const role = (user.role || '').toLowerCase();
    const targetRiderId = role === 'rider' ? user.id : requestedRiderId || user.id;

    const rider = await prisma.rider.findUnique({
      where: { id: targetRiderId },
      select: { id: true, status: true, isActive: true },
    });
    if (!rider) {
      return NextResponse.json({ error: 'Rider not found' }, { status: 404 });
    }

    const now = new Date();
    const cutoff48h = new Date(now.getTime() - 48 * 60 * 60 * 1000);
    const cutoff2h = new Date(now.getTime() - 2 * 60 * 60 * 1000);
    const todayBkk = toBangkokDateString(now);
    const bkkHour = new Date(now.getTime() + 7 * 60 * 60 * 1000).getUTCHours();

    const jobs = await prisma.job.findMany({
      where: {
        OR: [
          { pickupRiderId: targetRiderId },
          { deliveryRiderId: targetRiderId },
          { riderId: targetRiderId },
        ],
        AND: [
          {
            OR: [
              { updatedAt: { gte: cutoff48h } },
              { status: { notIn: ['completed', 'delivered', 'cancel'] } },
            ],
          },
        ],
      },
      select: {
        id: true,
        status: true,
        customerName: true,
        pickupLocation: true,
        dropoffLocation: true,
        pickupRiderId: true,
        deliveryRiderId: true,
        riderId: true,
        pickupScheduledAt: true,
        deliveryScheduledAt: true,
        scheduledAt: true,
        isStuck: true,
        legsJson: true,
        adminNotesJson: true,
        updatedAt: true,
      },
    });

    const activeTasks: Array<{
      taskId: string;
      jobId: string;
      legType: 'pickup' | 'delivery';
      customerName: string;
      location: string;
      timeLabel: string;
    }> = [];
    const recentlyCancelledJobIds: string[] = [];
    const recentlyCompletedTaskIds: string[] = [];

    const pickupCompletedStatuses = new Set([
      'picked_up',
      'billing',
      'active',
      'ready_to_wash',
      'washed',
      'delivery',
      'completed',
      'delivered',
      'cancel',
    ]);
    const deliveryInactiveStatuses = new Set([
      'tba',
      'pending',
      'pickup',
      'cancel',
      'return',
      'topup',
    ]);

    for (const j of jobs) {
      const updatedRecent = j.updatedAt && j.updatedAt >= cutoff2h;
      if (j.status === 'cancel' && updatedRecent) {
        recentlyCancelledJobIds.push(j.id);
      }

      // Pickup leg
      if (j.pickupRiderId === targetRiderId || (!j.pickupRiderId && j.riderId === targetRiderId)) {
        const taskId = `${j.id}-pickup`;
        const isPickupCompleted = pickupCompletedStatuses.has(j.status);
        const isPickupActive = j.status === 'accepted' || j.status === 'pickup';

        if (isPickupCompleted && j.status !== 'cancel' && updatedRecent) {
          recentlyCompletedTaskIds.push(taskId);
        } else if (isPickupActive && !isPickupCompleted) {
          const schedAt = safeParseDate(j.pickupScheduledAt, safeParseDate(j.scheduledAt, now));
          if (toBangkokDateString(schedAt) <= todayBkk) {
            activeTasks.push({
              taskId,
              jobId: j.id,
              legType: 'pickup',
              customerName: j.customerName || 'ลูกค้า',
              location: j.pickupLocation || '-',
              timeLabel: formatBangkokTimeLabel(schedAt),
            });
          }
        }
      }

      // Delivery leg
      if (j.deliveryRiderId === targetRiderId) {
        const taskId = `${j.id}-delivery`;
        let isDeliveredStage = false;
        if (j.status === 'delivery' && j.adminNotesJson) {
          try {
            const parsedNotes = JSON.parse(j.adminNotesJson);
            if (parsedNotes?.kanbanStage === 'delivered') {
              isDeliveredStage = true;
            }
          } catch {}
        }
        let deliveryOutboundCompleted = false;
        if (j.legsJson) {
          try {
            const parsedLegs = JSON.parse(j.legsJson);
            if (parsedLegs?.deliveryOutbound?.status === 'completed') {
              deliveryOutboundCompleted = true;
            }
          } catch {}
        }

        const isTerminal =
          ['delivered', 'completed', 'cancel'].includes(j.status) ||
          isDeliveredStage ||
          deliveryOutboundCompleted;
        const isDeliveryActive = !deliveryInactiveStatuses.has(j.status) && !j.isStuck;

        if (isTerminal && j.status !== 'cancel' && updatedRecent) {
          recentlyCompletedTaskIds.push(taskId);
        } else if (isDeliveryActive && !isTerminal) {
          const schedAt = safeParseDate(j.deliveryScheduledAt, safeParseDate(j.scheduledAt, now));
          if (toBangkokDateString(schedAt) <= todayBkk) {
            activeTasks.push({
              taskId,
              jobId: j.id,
              legType: 'delivery',
              customerName: j.customerName || 'ลูกค้า',
              location: j.dropoffLocation || '-',
              timeLabel: formatBangkokTimeLabel(schedAt),
            });
          }
        }
      }
    }

    return NextResponse.json(
      {
        ok: true,
        riderId: rider.id,
        riderStatus: rider.status,
        bkkHour,
        isAfter10AmBkk: bkkHour >= 10,
        activeTasks,
        recentlyCancelledJobIds,
        recentlyCompletedTaskIds,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err: any) {
    console.error('[GET /api/rider/task-snapshot] Error:', err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
