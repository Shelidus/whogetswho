import { createRuntimeExclusionApi } from '@/lib/exclusions/route-runtime';

type ExclusionsRouteContext = { params: Promise<{ groupId: string }> };

export async function GET(request: Request, { params }: ExclusionsRouteContext) {
  const { groupId } = await params;
  return createRuntimeExclusionApi().get(request, groupId);
}

export async function PUT(request: Request, { params }: ExclusionsRouteContext) {
  const { groupId } = await params;
  return createRuntimeExclusionApi().replace(request, groupId);
}
