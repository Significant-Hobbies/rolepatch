import { NativeDisclosure, NativeSummary } from '@saas-maker/ui/components/native-controls';
import { ExtensionSetupCard } from '@/components/extension-setup-card';
import { OperationalReadinessCard } from '@/components/operational-readiness-card';
import { SettingsForm } from '@/components/settings-form';
import { ResumeApiAccess } from '@/components/resume-api-access';
import { ResumeOAuthConsent } from '@/components/resume-oauth-consent';
import { getOperationalReadiness } from '@/lib/operational-readiness';

import { requireWorkspaceSignIn, type WorkspaceSearchParams } from '@/lib/workspace-access';

export const dynamic = 'force-dynamic';

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: WorkspaceSearchParams;
}) {
  await requireWorkspaceSignIn('/settings', searchParams);
  const readiness = await getOperationalReadiness();

  return (
    <main className="max-w-4xl mx-auto px-4 py-6 sm:px-6 sm:py-10">
      <div className="mb-8">
        <h1 className="text-3xl font-bold tracking-tight">Settings</h1>
        <p className="text-sm text-[var(--muted-foreground)] mt-2">
          Manage your AI provider, connected tools and feature availability.
        </p>
      </div>
      <div className="space-y-4">
        <ResumeOAuthConsent />
        <section aria-labelledby="provider-heading">
          <h2 id="provider-heading" className="mb-3 text-lg font-semibold">
            AI provider
          </h2>
          <SettingsForm />
        </section>
        <ResumeApiAccess />
        <NativeDisclosure className="rounded-xl border border-[var(--border)] bg-[var(--card)]/30">
          <NativeSummary className="cursor-pointer p-5 font-semibold">
            Set up the Chrome extension
          </NativeSummary>
          <ExtensionSetupCard />
        </NativeDisclosure>
        <NativeDisclosure className="rounded-xl border border-[var(--border)] bg-[var(--card)]/30">
          <NativeSummary className="cursor-pointer p-5 font-semibold">
            Check feature availability
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              {readiness.items.filter((item) => item.status === 'ready').length} of{' '}
              {readiness.items.length} ready
            </span>
          </NativeSummary>
          <OperationalReadinessCard readiness={readiness} />
        </NativeDisclosure>
      </div>
    </main>
  );
}
