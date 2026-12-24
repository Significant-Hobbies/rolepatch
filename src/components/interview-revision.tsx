'use client';

import { Button } from '@saas-maker/ui/components/button';
import { Label } from '@saas-maker/ui/components/label';
import { Input } from '@saas-maker/ui/components/input';
import { NativeSelect } from '@saas-maker/ui/components/native-controls';
import { Textarea } from '@saas-maker/ui/components/textarea';
import {
  ArrowDownAZ,
  ArrowUpZA,
  ArrowLeft,
  ArrowRight,
  CircleCheck,
  Eye,
  Pencil,
  Plus,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { callCareer } from '@/lib/actions/career-records';
import type { CareerData, CareerRecord } from '@/lib/career-tools';

const topic = (item: CareerRecord) => item.data.context || 'General';
const answered = (item: CareerRecord) => Boolean(item.data.value?.trim());

export function InterviewRevision({
  profileId,
  onDirty,
}: {
  profileId: string;
  onDirty: (dirty: boolean) => void;
}) {
  const [sort, setSort] = useState('id');
  const [descending, setDescending] = useState(false);
  const [savedRecord, setSavedRecord] = useState<{ id: string }>();
  const [items, setItems] = useState<CareerRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [missing, setMissing] = useState(false);
  const [selected, setSelected] = useState('');
  const [shown, setShown] = useState(false);
  const [draft, setDraft] = useState<CareerRecord | 'new'>();
  useEffect(() => {
    let active = true;
    setLoading(true);
    async function load(canRetry = true): Promise<void> {
      const rows: CareerRecord[] = [];
      let cursor: string | undefined;
      do {
        const result = await callCareer('rolepatch_career_records_list', {
          profile_id: profileId,
          interview_only: true,
          sort_by: sort,
          sort_direction: descending ? 'desc' : 'asc',
          limit: 100,
          cursor,
        });
        if (!active) return;
        if (!result.ok && result.code === 'invalid_cursor' && canRetry) return load(false);
        if (!result.ok || !('records' in result) || !result.records)
          throw new Error('Unexpected career record response.');
        rows.push(...result.records);
        cursor = result.next_cursor ?? undefined;
      } while (cursor);
      setItems(rows);
      if (savedRecord && !rows.some((row) => row.id === savedRecord.id)) setShown(false);
      setLoading(false);
    }
    load().catch(() => {
      if (active) setError('Could not load your questions. Reload to try again.');
    });
    return () => {
      active = false;
    };
  }, [profileId, sort, descending, savedRecord]);
  const queue = items.filter(
    (item) => (!filter || topic(item) === filter) && (!missing || !answered(item))
  );
  const index = Math.max(
    0,
    queue.findIndex((item) => item.id === selected)
  );
  const current = queue[index];
  function select(id: string) {
    setSelected(id);
    setShown(false);
  }
  function edit(item?: CareerRecord | 'new') {
    setDraft(item);
    onDirty(Boolean(item));
  }
  if (error) return <p role="alert">{error}</p>;
  if (loading) return <p role="status">Loading questions…</p>;
  if (draft)
    return (
      <QuestionEditor
        profileId={profileId}
        record={draft === 'new' ? undefined : draft}
        category={filter}
        cancel={() => edit()}
        saved={(record) => {
          setLoading(true);
          setSavedRecord({ id: record.id });
          if (filter !== topic(record)) setFilter('');
          if (answered(record)) setMissing(false);
          setSelected(record.id);
          setShown(true);
          edit();
        }}
      />
    );
  return (
    <section aria-label="Interview practice" className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
        <NativeSelect
          aria-label="Topic"
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value);
            select('');
          }}
          className="h-10 w-full sm:w-auto min-w-0 max-w-full sm:max-w-60 rounded-lg border bg-background px-3 text-sm"
        >
          <option value="">All topics</option>
          {Array.from(new Set(items.map(topic))).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </NativeSelect>
        <div className="flex min-w-0 items-center gap-1">
          <NativeSelect
            aria-label="Sort questions by"
            className="h-10 min-w-0 w-full sm:w-auto rounded-lg border bg-background px-2 text-sm"
            value={sort}
            onChange={(event) => {
              setSort(event.target.value);
              select('');
            }}
          >
            <option value="id">Original order</option>
            <option value="category">Topic</option>
            <option value="company">Company</option>
            <option value="question">Question</option>
            <option value="answered">Answered</option>
            <option value="custom">Custom order</option>
          </NativeSelect>
          <Button
            variant="outline"
            size="icon"
            className="size-10 shrink-0"
            aria-label={descending ? 'Sort ascending' : 'Sort descending'}
            title={descending ? 'Sort ascending' : 'Sort descending'}
            onClick={() => {
              setDescending(!descending);
              select('');
            }}
          >
            {descending ? <ArrowUpZA /> : <ArrowDownAZ />}
          </Button>
        </div>
        <Button
          variant={missing ? 'secondary' : 'outline'}
          aria-pressed={missing}
          onClick={() => {
            setMissing(!missing);
            select('');
          }}
        >
          Unanswered
        </Button>
        <Button className="sm:ml-auto" onClick={() => edit('new')}>
          <Plus />
          Add question
        </Button>
      </div>
      {current ? (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
          <article id="practice-question" className="min-w-0 rounded-xl border bg-card">
            <div className="flex gap-px overflow-hidden px-5 pt-5" aria-hidden="true">
              {queue.map((row, i) => (
                <span
                  key={row.id}
                  className={`h-1 flex-1 rounded-full mx-px ${i === index ? 'bg-primary' : answered(row) ? 'bg-emerald-500' : 'bg-muted'}`}
                />
              ))}
            </div>
            <div className="space-y-5 p-4 sm:p-7 [overflow-wrap:anywhere]">
              <p className="text-sm text-muted-foreground">
                {current.data.employer && (
                  <strong className="mr-2 text-foreground">{current.data.employer}</strong>
                )}
                {topic(current)}
              </p>
              <h2
                aria-live="polite"
                className="text-balance text-2xl font-semibold tracking-tight sm:text-3xl"
              >
                {current.title}
              </h2>
              {shown && (
                <div className="space-y-4">
                  {current.data.summary && (
                    <div className="rounded-lg bg-muted/60 p-4 text-sm leading-6">
                      <strong className="mb-1 block">Answer guide</strong>
                      {current.data.summary}
                    </div>
                  )}
                  <div>
                    <strong className="text-sm">Your answer</strong>
                    <p className="mt-1 whitespace-pre-wrap leading-7">
                      {current.data.value || 'No answer saved yet.'}
                    </p>
                  </div>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                {(current.data.summary || answered(current)) && (
                  <Button variant="outline" aria-expanded={shown} onClick={() => setShown(!shown)}>
                    <Eye />
                    {shown ? 'Hide notes' : answered(current) ? 'Reveal answer' : 'Show guide'}
                  </Button>
                )}
                <Button onClick={() => edit(current)}>
                  <Pencil />
                  {answered(current) ? 'Edit answer' : 'Write answer'}
                </Button>
              </div>
            </div>
            <footer className="flex items-center justify-between border-t p-1 sm:p-3">
              <Button variant="ghost" disabled={!index} onClick={() => select(queue[index - 1].id)}>
                <ArrowLeft />
                Previous
              </Button>
              <span className="text-xs tabular-nums text-muted-foreground">
                {index + 1} of {queue.length}
              </span>
              <Button
                variant="ghost"
                disabled={queue.length === 1}
                onClick={() => select(queue[(index + 1) % queue.length].id)}
              >
                {index === queue.length - 1 ? 'Restart' : 'Next'}
                <ArrowRight />
              </Button>
            </footer>
          </article>
          <div className="min-w-0 rounded-xl border">
            <div className="flex items-center justify-between border-b p-4 text-sm">
              <strong>Questions</strong>
              <span className="text-muted-foreground">
                {items.filter(answered).length} of {items.length} answered overall
              </span>
            </div>
            <div className="max-h-96 overflow-y-auto p-2">
              {queue.map((row, i) => (
                <Button
                  variant="ghost"
                  type="button"
                  key={row.id}
                  aria-current={i === index ? 'step' : undefined}
                  className="flex h-auto w-full items-start justify-start gap-3 rounded-lg p-3 text-left text-sm font-normal whitespace-normal hover:bg-muted aria-current:bg-secondary"
                  onClick={() => {
                    select(row.id);
                    document
                      .getElementById('practice-question')
                      ?.scrollIntoView({ block: 'nearest' });
                  }}
                >
                  {answered(row) ? (
                    <CircleCheck
                      aria-label="Answered"
                      className="mt-0.5 size-4 shrink-0 text-emerald-600"
                    />
                  ) : (
                    <span className="text-muted-foreground tabular-nums">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                  )}
                  <span className="[overflow-wrap:anywhere]">{row.title}</span>
                </Button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <p className="rounded-xl border border-dashed p-6 text-sm">
          {items.length
            ? 'All questions in this selection have answers. Turn off Unanswered to practise again.'
            : 'Add your first interview question to start practising.'}
        </p>
      )}
    </section>
  );
}

function questionPatch(form: FormData, record?: CareerRecord) {
  const field = (key: string) => String(form.get(key) ?? '').trim();
  const data: CareerData = {};
  const clear_fields: (keyof CareerData)[] = [];
  for (const [key, name] of [
    ['context', 'topic'],
    ['employer', 'company'],
    ['value', 'answer'],
    ['summary', 'guide'],
  ] as const) {
    const value = field(name);
    const previous = record?.data[key] ?? '';
    const normalized = previous.replace(/\r\n?/g, '\n').trim();
    if (
      value ===
      (key === 'context' || key === 'employer' ? normalized.replaceAll('\n', '') : normalized)
    )
      continue;
    if (value) data[key] = value;
    else clear_fields.push(key);
  }
  const position = field('position');
  if (position) data.interview_order = Number(position);
  else if (record?.data.interview_order) clear_fields.push('interview_order');
  const question = field('question');
  // Textareas normalize line endings. Preserve unchanged MCP titles byte for byte.
  const title =
    record && question === record.title.replace(/\r\n?/g, '\n') ? record.title : question;
  return { title, data, clear_fields };
}

function QuestionEditor({
  profileId,
  record,
  category,
  cancel,
  saved,
}: {
  profileId: string;
  record?: CareerRecord;
  category: string;
  cancel: () => void;
  saved: (record: CareerRecord) => void;
}) {
  const [id] = useState(() => record?.id ?? `interview:${crypto.randomUUID()}`);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const patch = questionPatch(new FormData(event.currentTarget), record);
    setPending(true);
    try {
      const result = await callCareer('rolepatch_career_records_upsert', {
        profile_id: profileId,
        id,
        expected_revision: record?.revision,
        kind: 'answer',
        ...patch,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (!('record' in result) || !result.record)
        throw new Error('Unexpected career record response.');
      saved(result.record);
    } catch {
      setError('Could not save. Your draft is still here.');
    } finally {
      setPending(false);
    }
  }
  return (
    <form onSubmit={save} className="max-w-3xl rounded-xl border bg-card p-5">
      <fieldset disabled={pending} className="grid min-w-0 gap-4 text-sm">
        <Label className="grid gap-2">
          Question
          <Textarea name="question" required maxLength={400} defaultValue={record?.title} />
        </Label>
        <div className="grid gap-3 sm:grid-cols-2">
          <Label className="grid gap-2">
            Topic
            <Input
              name="topic"
              maxLength={8000}
              defaultValue={record ? record.data.context : category}
            />
          </Label>
          <Label className="grid gap-2">
            Company
            <Input name="company" maxLength={400} defaultValue={record?.data.employer} />
          </Label>
        </div>
        <Label className="grid gap-2">
          Answer guide
          <Textarea name="guide" maxLength={8000} defaultValue={record?.data.summary} />
        </Label>
        <Label className="grid gap-2">
          Your answer
          <Textarea
            name="answer"
            className="min-h-36"
            maxLength={8000}
            defaultValue={record?.data.value}
            placeholder="Write it the way you’d say it out loud."
          />
        </Label>
        <Label className="grid gap-2">
          Custom position
          <Input
            name="position"
            type="number"
            min={1}
            max={1000000}
            defaultValue={record?.data.interview_order}
            placeholder="Unnumbered questions come last"
          />
        </Label>
        {error && <p role="alert">{error}</p>}
        <div className="flex gap-2">
          <Button type="submit">{pending ? 'Saving…' : 'Save question'}</Button>
          <Button type="button" variant="outline" onClick={cancel}>
            Cancel
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
