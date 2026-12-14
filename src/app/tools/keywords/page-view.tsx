import { Label } from '@saas-maker/ui/components/label';
import { Textarea } from '@saas-maker/ui/components/textarea';
import { Button } from '@saas-maker/ui/components/button';
import Link from 'next/link';
import type { useKeywordsToolPageSourceState } from './page-state';

function scoreColor(score: number) {
  'use no memo';
  if (score > 70) return { stroke: 'var(--accent)', text: 'text-[var(--accent)]' };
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
        <span className={`text-4xl font-black ${color.text}`}>{score}%</span>
        <span className="text-[10px] font-bold text-[var(--muted-foreground)] uppercase tracking-widest">
          Keyword coverage
        </span>
      </div>
    </div>
  );
}

export function KeywordsToolPageView(view: ReturnType<typeof useKeywordsToolPageSourceState>) {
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
          <Textarea
            id="keyword-resume"
            value={view.resumeText}
            onChange={(e) => {
              view.setResumeText(e.target.value);
              view.setResult(null);
            }}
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
            value={view.jdText}
            onChange={(e) => {
              view.setJdText(e.target.value);
              view.setResult(null);
            }}
            placeholder="Paste the job description here..."
            className="input-base min-h-[240px] resize-y font-mono text-sm"
          />
        </div>
      </div>

      <div className="flex justify-center mb-10">
        <Button
          variant="ghost"
          onClick={view.handleAnalyze}
          disabled={!view.canAnalyze}
          className="bg-[var(--accent)] hover:bg-[var(--accent)]/90 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold px-8 py-3 rounded-xl text-lg transition-colors"
        >
          Analyze
        </Button>
      </div>

      {view.result && (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-2xl overflow-hidden p-6 sm:p-8">
          <div className="flex flex-col items-center mb-8">
            {view.result.totalKeywords > 0 ? (
              <ScoreCircle
                score={Math.round(
                  (view.result.matchedKeywords.length / view.result.totalKeywords) * 100
                )}
              />
            ) : (
              <p>No usable keywords found in this job description.</p>
            )}
            <p className="text-sm text-[var(--muted-foreground)] mt-4">
              {view.result.matchedKeywords.length} of {view.result.totalKeywords} keywords matched
            </p>
            <p className="text-sm text-[var(--muted-foreground)] mt-2 max-w-xl text-center">
              Matched terms divided by extracted terms. This uses literal text matches, including
              substrings, and can miss synonyms or count partial words. It does not predict an
              employer’s ATS decision, job fit, or interview chances. Add a missing term only if
              your experience supports it.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {view.result.matchedKeywords.length > 0 && (
              <div>
                <p className="text-[10px] font-black text-[var(--accent)] uppercase tracking-widest mb-3">
                  Matched keywords ({view.result.matchedKeywords.length})
                </p>
                <div className="flex flex-wrap gap-2">
                  {view.result.matchedKeywords.map((kw) => (
                    <span
                      key={kw}
                      className="px-2.5 py-1 text-xs font-medium rounded-full bg-[var(--accent)]/15 text-[var(--accent)] border border-[var(--accent)]/20"
                    >
                      {kw}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {view.result.missingKeywords.length > 0 && (
              <div>
                <p className="text-[10px] font-black text-red-400 uppercase tracking-widest mb-3">
                  Missing keywords ({view.result.missingKeywords.length})
                </p>
                <div className="flex flex-wrap gap-2">
                  {view.result.missingKeywords.map((kw) => (
                    <span
                      key={kw}
                      className="px-2.5 py-1 text-xs font-medium rounded-full bg-red-500/15 text-red-400 border border-red-500/20"
                    >
                      {kw}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <p className="mt-8 text-sm leading-6 text-[var(--muted-foreground)]">
        Keyword coverage is one part of a review. Follow the{' '}
        <Link href="/tools" className="text-foreground underline underline-offset-2">
          resume review path
        </Link>{' '}
        to check structure, improve supported bullets and compare the final wording. Review the
        exported document&apos;s layout yourself before applying.
      </p>
      <div className="mt-16 text-center">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-8 max-w-xl mx-auto">
          <p className="text-[var(--muted-foreground)] mb-4">
            Review suggested edits against your actual experience.
          </p>
          <Link
            href="/dashboard"
            className="inline-block bg-[var(--accent)] hover:bg-[var(--accent)]/90 text-white font-bold px-6 py-3 rounded-xl transition-colors"
          >
            Try RolePatch free &rarr;
          </Link>
        </div>
      </div>
    </main>
  );
}
