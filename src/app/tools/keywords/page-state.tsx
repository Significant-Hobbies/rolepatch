'use client';

import { KeywordsToolPageView } from './page-view';
import { useState } from 'react';

import { type ATSResult, calculateATSScore } from '@/lib/ats-score';

const sampleResume =
  'Platform engineer. Built Python services on AWS and automated deployments with Docker. Reduced release time from 40 minutes to 12.';
const sampleJob =
  'Platform engineer to build Python services on AWS. Experience with Docker and Kubernetes required.';

export function useKeywordsToolPageSourceState() {
  const [resumeText, updateResume] = useState('');
  const [jdText, updateJob] = useState('');
  const [result, setResult] = useState<ATSResult | null>(null);

  const [baseline, setBaseline] = useState<{ matched: number; total: number } | null>(null);

  const canAnalyze = resumeText.trim().length > 0 && jdText.trim().length > 0;

  const isSample = resumeText === sampleResume && jdText === sampleJob;
  const isEmpty = !resumeText && !jdText;

  function setResumeText(text: string) {
    updateResume(text);
    setResult(null);
    if (text === sampleResume && jdText === sampleJob) setBaseline(null);
  }

  function setJdText(text: string) {
    updateJob(text);
    setBaseline(null);
    setResult(null);
  }

  function clearFields() {
    setResumeText('');
    setJdText('');
    document.getElementById('keyword-resume')?.focus();
  }

  function revise() {
    if (!result?.totalKeywords || isSample) return;
    setBaseline(
      baseline ?? { matched: result.matchedKeywords.length, total: result.totalKeywords }
    );
    setResult(null);
    document.getElementById('keyword-resume')?.focus();
  }

  function toggleSample() {
    if (!isEmpty && !isSample) return;
    setResumeText(isSample ? '' : sampleResume);
    setJdText(isSample ? '' : sampleJob);
    setResult(isSample ? null : calculateATSScore(sampleResume, sampleJob));
  }

  function handleAnalyze() {
    const r = calculateATSScore(resumeText, jdText);
    setResult(r);
  }

  return {
    resumeText,
    setResumeText,
    baseline,
    revise,
    clearFields,
    jdText,
    setJdText,
    isEmpty,
    isSample,
    toggleSample,
    handleAnalyze,
    canAnalyze,
    result,
  };
}

export default function KeywordsToolPage() {
  return <KeywordsToolPageView {...useKeywordsToolPageSourceState()} />;
}
