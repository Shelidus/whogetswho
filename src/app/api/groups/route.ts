import { createRuntimeGroupApi } from '@/lib/groups/route-runtime';

export async function POST(request: Request) {
  return createRuntimeGroupApi().create(request);
}

export async function GET(request: Request) {
  return createRuntimeGroupApi().list(request);
}