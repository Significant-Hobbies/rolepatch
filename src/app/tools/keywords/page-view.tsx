import { Label } from '@saas-maker/ui/components/label';
import { Textarea } from '@saas-maker/ui/components/textarea';
import { Button } from '@saas-maker/ui/components/button';
import Link from 'next/link';
import type { useKeywordsToolPageSourceState } from './page-state';

import { PartialMatches } from '../partial-matches';

function scoreColor(score: number) {
  'use no memo';
  if (score > 70) return { stroke: '#34d399', text: 'text-emerald-400' };
  if (score >= 40) return { stroke: '#f59e0b', text: 'text-amber-400' };
  return { stroke: '#ef4444', text: 'text-red-400' };
}

function ScoreCircle({ score }: { score: number }) {
  'use no memo';
  const color = scoreColor(score);
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (score / 100) * circumference;

  return (
    <div className="relative flex items-center justify-center w-[140px] h-[140px]">
      <svg width="140" height="140" className="-rotate-90 absolute">
        <circle cx="70" cy="70" r={radius} fill="none" stroke="var(--border)" strokeWidth="8" />
        <circle
          cx="70"
          cy="70"
          r={radius}
          fill="none"
          stroke={color.stroke}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className="transition-all duration-700"
        />
      </svg>
      <div className="flex flex-col items-center">
        <span className={`text-3xl font-black ${color.text}`}>{score}%</span>
        <span className="max-w-[76px] text-center text-[10px] font-bold leading-3 text-[var(--muted-foreground)] uppercase tracking-wide">
          Keyword coverage
        </span>
      </div>
    </div>
  );
}

function downloadRevisedResume(source: string) {
  const url = URL.createObjectURL(new Blob([source], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'revised-resume.txt';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Checker = ReturnType<typeof useKeywordsToolPageSourceState>;

export function KeywordsToolPageView(view: Checker) {
  'use no memo';
  return (
    <main className="max-w-6xl mx-auto px-6 py-16">
      <div className="text-center mb-8 space-y-4">
        <h1 className="font-serif text-4xl sm:text-5xl font-bold tracking-tight text-foreground">
          Free Resume Keyword Checker
        </h1>
        <p className="text-[var(--muted-foreground)] text-lg max-w-2xl mx-auto leading-relaxed">
          Compare your resume with a job description in your browser. No sign-in required.
        </p>
        {(view.isEmpty || view.isSample) && (
          <div className="space-y-2">
            <Button type="button" variant="outline" onClick={view.toggleSample}>
              {view.isSample ? 'Clear example' : 'Try a sample comparison'}
            </Button>
            {view.isSample && view.result && (
              <p role="status" className="mx-auto max-w-xl text-sm leading-6">
                {view.result.matchedKeywords.length} of {view.result.totalKeywords} terms match. The
                job asks for Kubernetes. This fictional resume supports Docker, so leave Kubernetes
                out unless you have used it.
              </p>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
        <div className="space-y-2">
          <Label
            htmlFor="keyword-resume"
            className="text-sm font-bold text-[var(--muted-foreground)] uppercase tracking-widest"
          >
            Your Resume
          </Label>
          {view.baseline && !view.result && (
            <p id="revision-tip" role="status" className="text-sm text-foreground">
              Before: {view.baseline.matched} of {view.baseline.total}. Revise one bullet to show
              what you did and what changed. Keep the same job to compare.
            </p>
          )}
          <Textarea
            id="keyword-resume"
            data-clarity-mask=""
            value={view.resumeText}
            onChange={(e) => view.setResumeText(e.target.value)}
            aria-describedby={view.baseline && !view.result ? 'revision-tip' : undefined}
            placeholder="Paste your resume text here..."
            className="input-base min-h-[240px] resize-y font-mono text-sm"
          />
        </div>
        <div className="space-y-2">
          <Label
            htmlFor="keyword-job"
            className="text-sm font-bold text-[var(--muted-foreground)] uppercase tracking-widest"
          >
            Job Description
          </Label>
          <Textarea
            id="keyword-job"
            data-clarity-mask=""
            value={view.jdText}
            onChange={(e) => view.setJdText(e.target.value)}
            placeholder="Paste the job description here..."
            className="input-base min-h-[240px] resize-y font-mono text-sm"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3 mb-8">
        <Button
          onClick={view.handleAnalyze}
          disabled={!view.canAnalyze}
          className="min-h-[44px] px-6 rounded-xl font-semibold"
        >
          {view.baseline ? 'Compare revision' : 'Analyze'}
        </Button>
        {!view.isEmpty && !view.isSample && (
          <Button type="button" variant="ghost" onClick={view.clearFields}>
            Clear both fields
          </Button>
        )}
      </div>

      {view.result && <CoverageResult {...view} result={view.result} />}

      <p className="mt-8 text-sm leading-6 text-[var(--muted-foreground)]">
        Keyword coverage is one part of a review. Follow the{' '}
        <Link href="/tools" className="text-foreground underline underline-offset-2">
          resume review path
        </Link>{' '}
        to check structure, improve supported bullets and compare the final wording. Review the
        exported document&apos;s layout yourself before applying.
      </p>

      <div className="mt-10 text-center">
        <a
          href="/sign-in?returnTo=%2Fjobs"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-block rounded-xl bg-foreground px-6 py-3 font-bold text-background"
        >
          Sign in to open Jobs <span aria-hidden="true">↗</span>
        </a>
        <p className="mt-3 text-sm text-[var(--muted-foreground)]">
          Track applications in a new tab. Your text stays in this checker until you clear it or
          leave this page.
        </p>
      </div>
    </main>
  );
}

function CoverageResult(view: Checker & { result: NonNullable<Checker['result']> }) {
  'use no memo';
  const { result } = view;
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-2xl overflow-hidden p-6 sm:p-8">
      <div className="flex flex-col items-center mb-8">
        {result.totalKeywords > 0 ? (
          <ScoreCircle
            score={Math.round((result.matchedKeywords.length / result.totalKeywords) * 100)}
          />
        ) : (
          <p>No usable keywords found in this job description.</p>
        )}
        {result.totalKeywords > 0 && (
          <p
            role={view.isSample ? undefined : 'status'}
            className="mt-4 text-center font-semibold text-foreground"
          >
            {view.baseline
              ? `Before: ${view.baseline.matched} of ${view.baseline.total}. Now: ${result.matchedKeywords.length} of ${result.totalKeywords}.`
              : `${result.matchedKeywords.length} of ${result.totalKeywords} keywords matched`}
          </p>
        )}
        <PartialMatches terms={result.partial} />
        {!view.isSample && result.totalKeywords > 0 && (
          <div className="mt-4 flex flex-wrap justify-center gap-3">
            <Button type="button" className="min-h-[44px]" onClick={view.revise}>
              {view.baseline ? 'Revise again' : 'Revise my resume'}
            </Button>
            {view.baseline && (
              <Button
                type="button"
                variant="outline"
                className="min-h-[44px]"
                onClick={() => downloadRevisedResume(view.resumeText)}
              >
                Download revised resume (.txt)
              </Button>
            )}
          </div>
        )}
        <p className="text-sm text-[var(--muted-foreground)] mt-2 max-w-xl text-center">
          Coverage counts whole terms and exact phrases. It can miss synonyms. It does not predict
          an employer’s ATS decision, job fit, or interview chances. Add a missing term only if your
          experience supports it.
        </p>
      </div>

      <div data-clarity-mask="" className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {result.matchedKeywords.length > 0 && (
          <div>
            <p className="text-[10px] font-black text-emerald-400 uppercase tracking-widest mb-3">
              Matched keywords ({result.matchedKeywords.length})
            </p>
            <div className="flex flex-wrap gap-2">
              {result.matchedKeywords.map((kw) => (
                <span
                  key={kw}
                  className="max-w-full break-words px-2.5 py-1 text-xs font-medium rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                >
                  {kw}
                </span>
              ))}
            </div>
          </div>
        )}

        {result.missingKeywords.length > 0 && (
          <div>
            <p className="text-[10px] font-black text-red-400 uppercase tracking-widest mb-3">
              Missing keywords ({result.missingKeywords.length})
            </p>
            <div className="flex flex-wrap gap-2">
              {result.missingKeywords.map((kw) => (
                <span
                  key={kw}
                  className="max-w-full break-words px-2.5 py-1 text-xs font-medium rounded-full bg-red-500/15 text-red-400 border border-red-500/20"
                >
                  {kw}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
