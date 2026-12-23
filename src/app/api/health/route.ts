import { NextResponse } from 'next/server';
import { pingDb } from '@/lib/db';

export async function GET() {
  const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);
  let dbStatus: 'ok' | 'unconfigured' | 'error' = 'unconfigured';

  if (hasDatabaseUrl) {
    try {
      await pingDb();
      dbStatus = 'ok';
    } catch {
      dbStatus = 'error';
    }
  }

  return NextResponse.json(
    {
      status: dbStatus === 'error' ? 'degraded' : 'ok',
      db: dbStatus,
      timestamp: new Date().toISOString(),
    },
    {
      status: dbStatus === 'error' ? 503 : 200,
      headers: { 'Cache-Control': 'private, no-store' },
    },
  );
}
