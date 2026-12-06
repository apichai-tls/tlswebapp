import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { resolveRequestUser } from '@/lib/server-auth';

export const dynamic = 'force-dynamic';

const POI_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

interface PoiCacheState {
  data: any[] | null;
  etag: string | null;
  cachedAt: number;
  inFlight: Promise<{ data: any[]; etag: string }> | null;
}

const globalForPoiCache = globalThis as unknown as {
  __tlsPoiCache?: PoiCacheState;
};

const poiCache: PoiCacheState = globalForPoiCache.__tlsPoiCache || {
  data: null,
  etag: null,
  cachedAt: 0,
  inFlight: null,
};
globalForPoiCache.__tlsPoiCache = poiCache;

async function loadFormattedPois(): Promise<{ data: any[]; etag: string }> {
  const pois = await prisma.pOI.findMany();
  const formattedPois = pois.map((p) => ({
    ...p,
    coords: { lat: p.lat, lng: p.lng },
  }));
  // Lightweight deterministic ETag based on count + first/last id + total name length
  let nameLenSum = 0;
  for (let i = 0; i < formattedPois.length; i++) {
    nameLenSum += formattedPois[i].name?.length || 0;
  }
  const firstId = formattedPois[0]?.id || 'none';
  const lastId = formattedPois[formattedPois.length - 1]?.id || 'none';
  const etag = `W/"poi-${formattedPois.length}-${nameLenSum}-${firstId.slice(0, 8)}-${lastId.slice(0, 8)}"`;
  poiCache.data = formattedPois;
  poiCache.etag = etag;
  poiCache.cachedAt = Date.now();
  return { data: formattedPois, etag };
}

export async function GET(req: NextRequest) {
  try {
    const { user } = await resolveRequestUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized: Valid session required' }, { status: 401 });
    }
    if (!user.isActive) {
      return NextResponse.json({ error: 'Forbidden: Account is deactivated' }, { status: 403 });
    }

    const forceFresh = req.nextUrl.searchParams.get('force') === '1';
    const ifNoneMatch = req.headers.get('if-none-match');
    const now = Date.now();

    if (!forceFresh && poiCache.data && poiCache.etag && now - poiCache.cachedAt < POI_CACHE_TTL_MS) {
      if (ifNoneMatch && ifNoneMatch === poiCache.etag) {
        return new Response(null, {
          status: 304,
          headers: {
            'ETag': poiCache.etag,
            'X-Cache': 'HIT',
            'Cache-Control': 'private, no-cache, must-revalidate',
          },
        });
      }
      return NextResponse.json(poiCache.data, {
        headers: {
          'ETag': poiCache.etag,
          'X-Cache': 'HIT',
          'Cache-Control': 'private, no-cache, must-revalidate',
        },
      });
    }

    if (!forceFresh && poiCache.inFlight) {
      const { data, etag } = await poiCache.inFlight;
      if (ifNoneMatch && ifNoneMatch === etag) {
        return new Response(null, {
          status: 304,
          headers: {
            'ETag': etag,
            'X-Cache': 'COALESCED',
            'Cache-Control': 'private, no-cache, must-revalidate',
          },
        });
      }
      return NextResponse.json(data, {
        headers: {
          'ETag': etag,
          'X-Cache': 'COALESCED',
          'Cache-Control': 'private, no-cache, must-revalidate',
        },
      });
    }

    const promise = loadFormattedPois().finally(() => {
      if (poiCache.inFlight === promise) {
        poiCache.inFlight = null;
      }
    });
    poiCache.inFlight = promise;

    const { data, etag } = await promise;
    if (ifNoneMatch && ifNoneMatch === etag) {
      return new Response(null, {
        status: 304,
        headers: {
          'ETag': etag,
          'X-Cache': 'MISS',
          'Cache-Control': 'private, no-cache, must-revalidate',
        },
      });
    }

    return NextResponse.json(data, {
      headers: {
        'ETag': etag,
        'X-Cache': 'MISS',
        'Cache-Control': 'private, no-cache, must-revalidate',
      },
    });
  } catch (error) {
    console.error('Failed to read POIs from Prisma:', error);
    return NextResponse.json([]);
  }
}
