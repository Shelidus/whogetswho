import { createRuntimeGroupApi } from '@/lib/groups/route-runtime';

type GroupRouteContext = { params: Promise<{ groupId: string }> };

export async function GET(request: Request, { params }: GroupRouteContext) {
  const { groupId } = await params;
  return createRuntimeGroupApi().get(request, groupId);
}

export async function PATCH(request: Request, { params }: GroupRouteContext) {
  const { groupId } = await params;
  return createRuntimeGroupApi().update(request, groupId);
}