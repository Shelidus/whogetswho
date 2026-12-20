import { createRuntimeGroupApi } from '@/lib/groups/route-runtime';

type GroupRouteContext = { params: Promise<{ groupId: string }> };

export async function POST(request: Request, { params }: GroupRouteContext) {
  const { groupId } = await params;
  return createRuntimeGroupApi().archive(request, groupId);
}