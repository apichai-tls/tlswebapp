import type { Prisma } from '@prisma/client'

/**
 * Generates the next sequential TLS system Job ID (e.g. `2026010651`, or `T2026010651` on tls_test)
 * using the exact same PostgreSQL advisory lock & prefix convention as `addJobAction` in `src/actions/db.ts`.
 * This guarantees Hotel QR & Reception orders share the exact same order number across
 * That Laundry Shop Admin, the Hotel Portal, and Guest tracking.
 */
export async function generateNextSequentialJobId(
  tx: Prisma.TransactionClient
): Promise<string> {
  const year = new Date().getFullYear().toString()
  const isTestDb =
    (process.env.DATABASE_URL || '').toLowerCase().includes('tls_test') ||
    process.env.NEXT_PUBLIC_IS_TEST_ENV === 'true'
  const prefix = isTestDb ? `T${year}` : year

  const seqLockKey = `job_seq:${prefix}`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${seqLockKey}))`

  const latestJob = await tx.job.findFirst({
    where: { id: { startsWith: prefix } },
    orderBy: { id: 'desc' },
    select: { id: true },
  })

  if (latestJob?.id) {
    const numericPart = latestJob.id.replace(/^T/, '').substring(4)
    const lastNum = parseInt(numericPart, 10)
    if (!Number.isNaN(lastNum)) {
      return `${prefix}${(lastNum + 1).toString().padStart(6, '0')}`
    }
  }

  return `${prefix}000001`
}
