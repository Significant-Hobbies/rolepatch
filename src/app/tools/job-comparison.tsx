'use client';

import { Button } from '@saas-maker/ui/components/button';
import { Label } from '@saas-maker/ui/components/label';
import { Textarea } from '@saas-maker/ui/components/textarea';
import { useState } from 'react';

import { type ATSResult, calculateATSScore } from '@/lib/ats-score';

function Matches({ result }: { result: ATSResult }) {
  if (!result.totalKeywords) {
    return <p>No keywords found. Include the job requirements and skills.</p>;
  }
  return (
    <div className="space-y-2 [overflow-wrap:anywhere]">
      <p className="font-semibold">
        {result.matchedKeywords.length} of {result.totalKeywords} keywords matched
      </p>
      {result.missingKeywords.length ? (
        <p>
          <strong>Missing from your text</strong> · {result.missingKeywords.slice(0, 8).join(', ')}
          {result.missingKeywords.length > 8 && ` and ${result.missingKeywords.length - 8} more`}.
          Only add skills you can support with experience.
        </p>
      ) : (
        <p>Your text contains all the terms this checker found.</p>
      )}
      <p>Keyword overlap alone cannot predict whether an employer will select you.</p>
    </div>
  );
}

function CompareJob({ resume }: { resume: string }) {
  const [open, setOpen] = useState(false);
  const [job, setJob] = useState('');
  const [last, setLast] = useState<{ text: string; result: ATSResult } | null>(null);

  function editJob(value: string) {
    setJob(value);
    setLast(null);
  }

  return (
    <section
      data-clarity-mask=""
      className="mt-6 rounded-lg border border-border p-4 text-sm leading-6"
    >
      <Button
        className="min-h-11"
        type="button"
        variant="outline"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? 'Hide job comparison' : 'Check against a job'}
      </Button>
      <p className="mt-2 text-[var(--muted-foreground)]">
        Use the text above and paste just the job description. Both stay in this tab.
      </p>
      <div hidden={!open} className="mt-4">
        <Label htmlFor="local-job">Job description</Label>
        <Textarea
          id="local-job"
          data-clarity-mask=""
          autoComplete="off"
          spellCheck={false}
          value={job}
          onChange={(event) => editJob(event.target.value)}
          className="mt-2 min-h-32 w-full resize-y"
        />
        <div className="my-3 flex flex-wrap gap-2">
          <Button
            className="min-h-11"
            type="button"
            disabled={!job.trim()}
            onClick={() => setLast({ text: resume, result: calculateATSScore(resume, job) })}
          >
            Compare keywords
          </Button>
          <Button
            className="min-h-11"
            type="button"
            variant="ghost"
            disabled={!job}
            onClick={() => editJob('')}
          >
            Clear job
          </Button>
        </div>
        <div role="status">{last?.text === resume && <Matches result={last.result} />}</div>
      </div>
    </section>
  );
}

export function JobComparison({ resume }: { resume: string }) {
  return (
    <>
      {resume.trim() && <CompareJob resume={resume} />}
      <p className="mt-6 text-sm leading-6 text-[var(--muted-foreground)]">
        <a
          href="/tools/keywords"
          target="_blank"
          rel="noopener noreferrer"
          className="text-foreground underline underline-offset-2"
        >
          Compare your resume with a job description
        </a>{' '}
        in a separate tab to start with blank fields.
      </p>
    </>
  );
}
