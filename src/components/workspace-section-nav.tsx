import { Button } from '@saas-maker/ui/components/button';
import {
  BookOpen,
  BriefcaseBusiness,
  FileText,
  ListChecks,
  Search,
  MessagesSquare,
  Sparkles,
  UserRound,
} from 'lucide-react';
import Link from 'next/link';

const icons: Record<string, typeof FileText> = {
  '/resume-builder': FileText,
  '/resume-builder/evidence': BookOpen,
  '/resume-builder/profile': UserRound,
  '/resume-builder/interviews': MessagesSquare,
  '/resume-builder/generate': Sparkles,
  '/jobs': BriefcaseBusiness,
  '/jobs/queue': ListChecks,
  '/jobs/discover': Search,
};

export function WorkspaceSectionNav({
  label,
  items,
  current,
  resumeId,
}: {
  label: string;
  items: readonly { href: string; label: string }[];
  current: string;
  resumeId?: string;
}) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-1 rounded-xl border bg-muted/40 p-1">
      {items.map(({ href, label }) => {
        const Icon = icons[href];
        return (
          <Button
            key={href}
            asChild
            size="sm"
            variant={href === current ? 'secondary' : 'ghost'}
            className={`min-h-10 grow px-2 text-xs lg:px-3 lg:text-sm ${href === current ? 'bg-background shadow-sm ring-1 ring-border' : 'text-muted-foreground'}`}
          >
            <Link
              href={resumeId ? { pathname: href, query: { resume: resumeId } } : href}
              aria-current={href === current ? 'page' : undefined}
              prefetch={false}
            >
              {Icon && <Icon aria-hidden="true" className="hidden lg:block" />}
              {label}
            </Link>
          </Button>
        );
      })}
    </nav>
  );
}
