# Personalization implementation plan and quality review

This review covers application answers, job ranking, cold email and LinkedIn. The examples use synthetic profiles. The writing review uses rendered templates and controlled model responses. No message was sent.

**Local verification** passed 645 tests across 41 API suites. The validation and ATS adapter packages built successfully. The API and extension passed TypeScript checks. The extension bundle passed during the initial review.

For accounts with several profiles, form answers, job suggestions and outreach exclude resumes linked to another profile. Unassigned resumes remain available to preserve existing uploads. A user with several candidates should verify which profile owns any unassigned file. The answer bank is still account-wide and personal preferences remain important to review.

## 1. Autofill and written answers

1. Resolve career fields from the selected resume first. Use saved profile facts to fill gaps and use the profile's contact information and explicit preferences when present. An unambiguous matching line in raw resume text can supply a short factual value. Leave dropdowns for review when the choices offer no supported equivalent.
2. Pass the selected profile, resume, title, employer, posting, question and field limits to the writer. The extension also supplies context for a single unsaved job.
3. Look up approved answers by the question, company and role. A prior motivation answer without a matching role cannot be reused verbatim. Keep distinct entries for different roles at one company.
4. Draft open-ended questions such as short additional-comments fields with AI. Use relevant resume evidence first and fill gaps from saved profile facts. Validate the draft and try one rewrite. If the question still lacks a supported answer, leave the field empty and show the reason in the review screen.
5. Check for repeated paragraphs across different questions. Avoid truncated sentences and unsupported yes/no answers.

Tests cover reversed dropdown order, CSE versus Computer Applications, B.Tech versus B.E., 120- and 140-character fields, changed candidates, changed jobs, duplicate answers, invented citations and unrelated evidence.

**Remaining limitation.** Keyword and skill checks can miss good paraphrases. A shared word also cannot prove that a claim is true. Review answers involving personal motivation, unusual terminology and sensitive decisions.

## 2. Job suggestions

1. Retrieve recent listings plus titles and categories relevant to the candidate. Use the current designation when there is no explicit target and the designation is meaningful.
2. Compare each requested role separately. Account for specialty conflicts before awarding a title match. Preserve the best fit across multiple targets.
3. Combine role fit with skills, experience, location and employment preferences. Apply score limits for issues such as a conflicting specialty even when the candidate likes the company. Show the reason for a mismatch.
4. Run one related and one distracting listing for each of the 26 discovery categories. Require a role score of at least 70 for the related listing and below 60 for its distractor.

The local comparison passed all 26 pairs. The following controlled example holds skills, experience, location, listing text and freshness constant. These are overall match scores out of 100.

| Candidate target | Backend Developer listing | Android Developer listing |
| --- | ---: | ---: |
| Backend Developer | 94 | 45 |
| Android Developer | 45 | 94 |

The role component for Android Developer versus Backend Developer changed from 84 to 27. Nurse versus physician now scores 22. These examples measure ordering on selected cases. Live precision, recall, and the number of suitable jobs per user depend on the available listings and candidate data.

## 3. Cold email

1. Put the role and matching skills in the subject when available. Remove empty placeholders and mention attachments only when present.
2. For recruiters, start with the role and one proof point. For hiring managers, give one or two relevant examples on separate lines. For founders and owners, start with the strongest relevant result. Use a project if the candidate has no relevant work history.
3. End with one request. Check for unsupported claims, including claims of a submitted application or a prior conversation. Preserve the wording of user-supplied as-is templates.
4. Test the same profile against backend and analytics jobs. Verify that the example and subject change. Test missing data and the no-model fallback separately.

### Rendered founder email

**Backend Engineer at Northwind | Node.js and PostgreSQL**

> Hi Priya,
>
> At Orbit, I built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%.
>
> I'd like to explore the Backend Engineer role at Northwind.
>
> What problem would you most like a new hire to solve?
>
> Best,<br>
> Arjun Rao

## 4. LinkedIn

1. Give greeting, role, proof, question and first name separate space in DMs. Keep connection notes compact and within the composer limit.
2. Use a single relevant example. Choose a founder, hiring-manager or recruiter starter when the recipient is known. Keep recipient assumptions out of an unspecified first contact.
3. Recheck character limits after formatting. Remove complete optional sentences before dropping the question. Test the generated, instant and starter paths.

### Rendered recruiter DM

> Hi Priya,
>
> I'm interested in the Data Analyst role at Northwind.
>
> On Cart Insights, I analyzed checkout trends in SQL and built a weekly dashboard in Tableau.
>
> Would it help if I sent my resume?
>
> Neha

## Quality assessment

The ratings are an engineering review of these examples. Each area gets up to two points each for relevance, factual support, readability, handling missing data and validation coverage. Reserve the last validation point for live evidence.

| Area | Relevance | Evidence | Readability | Missing data | Validation | Rating |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Autofill and custom answers | 2 | 1 | 2 | 2 | 1 | 8/10 |
| Recommendations | 1 | 2 | 2 | 2 | 1 | 8/10 |
| Cold email | 2 | 2 | 2 | 2 | 1 | 9/10 |
| LinkedIn | 2 | 2 | 2 | 2 | 1 | 9/10 |

The deductions reflect limitations in semantic evidence checks and coverage of uncommon specialties. The outreach scores reflect the reviewed examples only. Response rates and actual placement in a recipient's inbox were outside this review.

### Reproduce the local review

Run from the repository root after installing dependencies and building the shared packages.

```powershell
npm.cmd run build --workspace @applypilot/validation
npm.cmd run build --workspace @applypilot/ats-adapters
node node_modules/typescript/bin/tsc --noEmit -p apps/api/tsconfig.json
node node_modules/typescript/bin/tsc --noEmit -p apps/extension/tsconfig.json
npm.cmd test --workspace @applypilot/api -- --silent
```

For the next review, use consented, anonymized profiles from several industries and experience levels. Compare the first ten recommendations against each candidate's choices. Track incorrect fills, answers needing edits, unsupported claims and whether recipients can identify the intended role, evidence and request after one read.
