import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import KeywordsToolPage from '@/app/tools/keywords/page';
import { calculateATSScore } from '@/lib/ats-score';

describe('public keyword coverage', () => {
  it('shows the matched fraction instead of the weighted ATS heuristic and clears stale results', () => {
    const resume = 'React';
    const jd = 'React React Python Docker Rust Kotlin';
    const result = calculateATSScore(resume, jd);
    const coverage = Math.round((result.matchedKeywords.length / result.totalKeywords) * 100);
    expect(result.score).not.toBe(coverage);
    render(<KeywordsToolPage />);
    const resumeInput = screen.getByPlaceholderText('Paste your resume text here...');
    fireEvent.change(resumeInput, { target: { value: resume } });
    fireEvent.change(screen.getByPlaceholderText('Paste the job description here...'), {
      target: { value: jd },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Analyze' }));
    expect(screen.getByText(`${coverage}%`)).toBeInTheDocument();
    expect(
      screen.getByText(
        `${result.matchedKeywords.length} of ${result.totalKeywords} keywords matched`
      )
    ).toBeInTheDocument();
    expect(screen.queryByText('ATS Score')).not.toBeInTheDocument();
    expect(screen.getByText(/does not predict an/)).toBeInTheDocument();
    fireEvent.change(resumeInput, { target: { value: 'Updated experience' } });
    expect(screen.queryByText(`${coverage}%`)).not.toBeInTheDocument();
  });

  it('runs a fictional comparison and clears both fields and the example result', () => {
    render(<KeywordsToolPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Try a sample comparison' }));
    expect(screen.getByRole('status')).toHaveTextContent('Kubernetes');
    expect(screen.getByText('kubernetes')).toBeInTheDocument();
    expect(screen.getByText('docker')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Download revised resume/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear example' }));
    expect(screen.getByLabelText('Your Resume')).toHaveValue('');
    expect(screen.getByLabelText('Job Description')).toHaveValue('');
    expect(screen.queryByText(/keywords matched/)).not.toBeInTheDocument();
  });

  it.each(['Your Resume', 'Job Description'])('protects edits in %s', (label) => {
    render(<KeywordsToolPage />);
    fireEvent.change(screen.getByLabelText(label), { target: { value: 'Draft' } });
    expect(screen.queryByRole('button', { name: /sample comparison/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(label), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Try a sample comparison' }));
    fireEvent.change(screen.getByLabelText(label), { target: { value: 'Edited' } });
    expect(screen.queryByRole('button', { name: 'Clear example' })).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByLabelText(label)).toHaveValue('Edited');
  });

  it('does not present a percentage when the job description has no usable terms', () => {
    render(<KeywordsToolPage />);
    fireEvent.change(screen.getByPlaceholderText('Paste your resume text here...'), {
      target: { value: 'React' },
    });
    fireEvent.change(screen.getByPlaceholderText('Paste the job description here...'), {
      target: { value: 'the and of' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Analyze' }));
    expect(
      screen.getByText('No usable keywords found in this job description.')
    ).toBeInTheDocument();
    expect(screen.queryByText('0%')).not.toBeInTheDocument();
  });
});

describe('revising a resume for one job', () => {
  function analyze() {
    render(<KeywordsToolPage />);
    const resume = screen.getByLabelText('Your Resume');
    const job = screen.getByLabelText('Job Description');
    fireEvent.change(resume, { target: { value: 'Built Python reports' } });
    fireEvent.change(job, { target: { value: 'Python SQL Docker' } });
    fireEvent.click(screen.getByRole('button', { name: 'Analyze' }));
    return { resume, job };
  }

  it('keeps the original counts through edits, including a lower result, then clears both fields', () => {
    const { resume, job } = analyze();
    const first = calculateATSScore('Built Python reports', 'Python SQL Docker');
    fireEvent.click(screen.getByRole('button', { name: 'Revise my resume' }));
    expect(resume).toHaveFocus();
    for (const text of ['Built Python and SQL reports', 'Shipped reports']) {
      fireEvent.change(resume, { target: { value: text } });
      expect(screen.queryByText(/keywords matched/)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Compare revision' }));
      const revised = calculateATSScore(text, 'Python SQL Docker');
      expect(screen.getByRole('status')).toHaveTextContent(
        `Before: ${first.matchedKeywords.length} of ${first.totalKeywords}. Now: ${revised.matchedKeywords.length} of ${first.totalKeywords}.`
      );
    }
    fireEvent.click(screen.getByRole('button', { name: 'Clear both fields' }));
    expect(resume).toHaveFocus();
    expect(resume).toHaveValue('');
    expect(job).toHaveValue('');
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('button', { name: 'Analyze' })).toBeDisabled();
  });

  it('downloads the exact current revised resume only while the comparison is current', async () => {
    const { resume, job } = analyze();
    const downloadName = /Download revised resume/;
    const revised = '  # José 李 — Python\n\nBuilt SQL reports 🚀  ';
    expect(screen.queryByRole('button', { name: downloadName })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Revise my resume' }));
    expect(screen.queryByRole('button', { name: downloadName })).toBeNull();
    fireEvent.change(resume, { target: { value: revised } });
    fireEvent.click(screen.getByRole('button', { name: 'Compare revision' }));

    const createObjectURL = vi.fn((_blob: Blob | MediaSource) => 'blob:resume');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal(
      'URL',
      class extends URL {
        static override createObjectURL = createObjectURL;
        static override revokeObjectURL = revokeObjectURL;
      }
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      expect(this.download).toBe('revised-resume.txt');
      expect(this.href).toBe('blob:resume');
      expect(this.isConnected).toBe(true);
    });
    try {
      fireEvent.click(screen.getByRole('button', { name: downloadName }));
      expect(click).toHaveBeenCalledTimes(1);
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      const blob = createObjectURL.mock.calls[0][0] as Blob;
      expect(blob.type).toBe('text/plain;charset=utf-8');
      const content = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blob);
      });
      expect(content).toBe(revised);
      expect(document.querySelector('a[download]')).toBeNull();
      await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:resume'), {
        timeout: 2500,
      });
    } finally {
      click.mockRestore();
      vi.unstubAllGlobals();
    }

    fireEvent.change(resume, { target: { value: `${revised} changed` } });
    expect(screen.queryByRole('button', { name: downloadName })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Compare revision' }));
    expect(screen.getByRole('button', { name: downloadName })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Revise again' }));
    expect(screen.queryByRole('button', { name: downloadName })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Compare revision' }));
    fireEvent.change(job, { target: { value: 'New job' } });
    expect(screen.queryByRole('button', { name: downloadName })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Analyze' }));
    expect(screen.queryByRole('button', { name: downloadName })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear both fields' }));
    expect(screen.queryByRole('button', { name: downloadName })).toBeNull();
  });

  it('invalidates comparison on any job edit and never compares the fictional sample', () => {
    const { job } = analyze();
    fireEvent.click(screen.getByRole('button', { name: 'Revise my resume' }));
    fireEvent.change(job, { target: { value: 'New role in Rust' } });
    expect(screen.queryByRole('button', { name: 'Compare revision' })).toBeNull();
    expect(screen.queryByText(/Before:/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear both fields' }));
    fireEvent.click(screen.getByRole('button', { name: 'Try a sample comparison' }));
    expect(screen.queryByRole('button', { name: 'Revise my resume' })).toBeNull();
  });

  it('opens sign-in for Jobs separately with no input in its URL', () => {
    analyze();
    const link = screen.getByRole('link', { name: /Sign in to open Jobs/i });
    expect(link).toHaveAttribute('href', '/sign-in?returnTo=%2Fjobs');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });
});

it.each(['ats-check', 'word-count'])('opens a blank keyword checker from %s', async (tool) => {
  const { default: Entry } =
    tool === 'ats-check'
      ? await import('@/app/tools/ats-check/page')
      : await import('@/app/tools/word-count/page');
  render(<Entry />);
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'Synthetic input for this tool only' },
  });
  const link = screen.getByRole('link', { name: 'Compare your resume with a job description' });
  expect(link).toHaveAttribute('href', '/tools/keywords');
  expect(link).toHaveAttribute('target', '_blank');
  expect(link).toHaveAttribute('rel', 'noopener noreferrer');
});

it('separates partial words from coverage in both the first check and revision', () => {
  render(<KeywordsToolPage />);
  const resume = screen.getByLabelText('Your Resume');
  fireEvent.change(resume, { target: { value: 'Draws dashboards in JavaScript with NoSQL.' } });
  fireEvent.change(screen.getByLabelText('Job Description'), {
    target: { value: 'Java and SQL and AWS' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Analyze' }));
  expect(screen.getByText('0 of 3 keywords matched')).toBeVisible();
  expect(screen.getByText(/java, sql, aws/i)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Revise my resume' }));
  fireEvent.change(resume, { target: { value: 'Java, SQL and AWS' } });
  fireEvent.click(screen.getByRole('button', { name: 'Compare revision' }));
  expect(screen.getByText('Before: 0 of 3. Now: 3 of 3.')).toBeVisible();
  expect(screen.queryByText(/Partial matches/)).toBeNull();
});
