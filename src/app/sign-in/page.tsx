import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { SignInForm } from '@/components/auth/sign-in-form';
import { getPageSession } from '@/lib/auth/page-session';
import { getSafeNextPath } from '@/lib/auth/redirect';

export const metadata: Metadata = {
  title: 'Sign in | MerryMeet',
  description: 'Sign in to your Secret Santa Planner dashboard with a one-time email code.',
};

type SignInPageProps = {
  searchParams: Promise<{ next?: string | string[] }>;
};

export default async function SignInPage({ searchParams }: SignInPageProps) {
  const params = await searchParams;
  const rawNext = Array.isArray(params.next) ? params.next[0] : params.next;
  const nextPath = getSafeNextPath(rawNext);
  const session = await getPageSession();
  if (session) redirect(nextPath);

  return <SignInForm nextPath={nextPath} />;
}
