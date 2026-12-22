import { createRuntimeExclusionApi } from '@/lib/exclusions/route-runtime';

export async function POST(request: Request) {
  return createRuntimeExclusionApi().validate(request);
}
