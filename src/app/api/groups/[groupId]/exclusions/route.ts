import { createRuntimeExclusionApi } from '@/lib/exclusions/route-runtime';

type ExclusionsRouteContext = { params: Promise<{ groupId: string }> };

export async function PUT(request: Request, { params }: ExclusionsRouteContext) {
  const { groupId } = await params;
  return createRuntimeExclusionApi().replace(request, groupId);
}
