export interface BlogPost {
  slug: string;
  title: string;
  seoTitle?: string;
  description: string;
  date: string; // ISO date (YYYY-MM-DD)
  readTime: string;
  content: string; // markdown-ish
}

/**
 * Single source of truth for blog post metadata + content.
 * Consumed by the blog index, the [slug] post page, and the RSS feed.
 */
export const blogPosts: BlogPost[] = [
  {
    slug: 'why-tailoring-resume-matters',
    title: 'How to tailor a resume to a job description',
    seoTitle: 'How to Tailor a Resume to a Job Description | RolePatch',
    description:
      'Use one project to write two different resume bullets. See which details to keep for a platform role or a support role, then check your edits.',
    date: '2026-03-16',
    readTime: '2 min',
    content: `One project can give you a strong opening bullet for two very different jobs. The trick is choosing which part of the work to put first.

Imagine you built a deployment script and wrote the troubleshooting guide for it. Releases went from 40 minutes to 12. You also trained six support engineers to diagnose failed deployments.

## Pick the evidence the job asks for

**Platform engineering role.** The posting asks for release automation. Lead with the change you made and the time it saved.

“Built a Python deployment script that cut release time from 40 minutes to 12.”

**Technical support role.** The posting asks for incident triage and team training. Start with who used your work.

“Trained six support engineers to diagnose failed deployments using a troubleshooting guide I wrote.”

These are fictional examples. Use your own facts. If you only know how a process changed, describe that change and leave out the numbers.

## Try it on your own resume

Pick one requirement near the top of the job description. Find a project where you did that work. Write one sentence that names your contribution, who used it and what changed.

Paste the old and new lines into the [resume bullet checker](/tools/bullet-check). Look at the verb and length suggestions. Keep the wording accurate even if a different verb would score higher. “Led” and “contributed to” describe different responsibilities.

## Check the final version

[Compare both drafts word by word](/tools/diff). If you used AI, look especially closely at new numbers, dates and claims of ownership. Remove anything you could not explain in an interview. Then read the first two bullets without the job description. Can you tell which role you wrote them for?`,
  },
  {
    slug: 'ats-score-explained',
    title: 'What does an ATS resume score actually measure?',
    seoTitle: 'ATS Resume Scores Explained With an Example | RolePatch',
    description:
      'Compare a resume structure check with a keyword match. Work through an example and see what a percentage can tell you before you apply.',
    date: '2026-03-16',
    readTime: '2 min',
    content: `A resume checker can give the same resume two different scores. One might flag a missing Experience heading. Another might flag a skill mentioned in the job description. Each calls for a different edit.

## Is the resume easy to read as plain text?

Copy the text from the file you intend to submit. Paste it into the [ATS resume structure checker](/tools/ats-check). Look for a role that lost its dates, two columns that ran together, or contact details that disappeared.

For example, if “2022–2025” sits beside the wrong employer in the pasted text, fix the layout in your original file. Export it and copy the text again. The checker sees what you paste, so it cannot tell you exactly how an employer will parse the file.

## Does the resume describe the work in the posting?

Open the [keyword checker](/tools/keywords) and choose **Try a sample comparison**. The platform engineering job asks for Docker and Kubernetes. The fictional resume mentions Docker and gives an example of automating deployments. It never says the candidate used Kubernetes.

The percentage shows how many of the extracted terms appear in the resume. For example, six matches out of eight terms would give 75% coverage. That percentage tells you nothing about the chance of getting an interview.

## Should you aim for a particular score?

There is no universal passing score. Even a high match can hide a missing requirement. A team’s hiring metrics, such as how many applicants move to an interview, measure something else entirely.

For each missing term, ask whether you can point to a specific project. If you used the skill, explain where. Otherwise leave it out. [Read the worked keyword example](/blog/resume-keywords-guide) to see how a missing term can also be a wording difference.`,
  },
  {
    slug: 'resume-keywords-guide',
    title: 'How to find resume keywords in a job description',
    seoTitle: 'How to Find Resume Keywords in a Job Description | RolePatch',
    description:
      'Work through a platform engineer posting. Learn when to add a missing term, when to keep your wording and when to leave a skill out.',
    date: '2026-03-16',
    readTime: '2 min',
    content: `Open the [free keyword checker](/tools/keywords) and choose **Try a sample comparison**. You can follow along without sharing a resume.

## Read the posting first

“Platform engineer to build Python services on AWS. Experience with Docker and Kubernetes required.”

The posting names four technologies and a task. Underline the required skills, then look for verbs that explain what you would do with them. If a term appears several times, read those sentences together. A repeated word might just be part of a team name.

## Sort the matches into three groups

**A skill with evidence.** The sample resume says the engineer built Python services on AWS. Keep the project and the tools together. A list of technologies alone would lose the connection.

**A wording difference.** The posting says “build” and the resume says “built.” A literal comparison can flag “build” as missing. The past tense already describes completed work clearly. Leave it alone.

**A gap in experience.** The resume mentions Docker. That alone gives you no basis for adding Kubernetes. If you did deploy a service to Kubernetes, name the service and describe your part in the deployment.

## What about soft skills?

Suppose another posting asks for clear incident communication. “Strong communicator” is hard to assess. A specific example gives the reader something to ask about. For instance, “Wrote outage updates for the support team and briefed the next shift on unresolved issues.”

## Make one edit and compare

Clear the example, paste your own resume and job description, and review the missing terms. Edit one bullet. Use the [word-level comparison](/tools/diff) to check what changed. If a keyword displaced the result of your work, put the result back.`,
  },
];

export const blogPostBySlug = (slug: string): BlogPost | undefined =>
  blogPosts.find((p) => p.slug === slug);

export const blogSlugs = (): string[] => blogPosts.map((p) => p.slug);
