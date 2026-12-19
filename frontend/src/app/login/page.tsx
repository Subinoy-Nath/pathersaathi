import LoginForm from './LoginForm';
import { sanitizeUserFacingMessage } from '@/lib/errorMessages';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ message?: string; mode?: string }>
}) {
  const resolvedParams = await searchParams;
  const message = resolvedParams?.message
    ? sanitizeUserFacingMessage(
        resolvedParams.message,
        'Something went wrong. Please try again.'
      )
    : undefined;
  const mode = resolvedParams?.mode;

  return <LoginForm message={message} initialMode={mode} />;
}
