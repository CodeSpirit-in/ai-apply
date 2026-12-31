/**
 * Landing page content. Everything here describes something the product actually does today.
 * No customer counts, testimonials or invented performance numbers.
 */

import { CHROME_WEB_STORE_URL, PLAN_LIMITS } from '@applypilot/config';

export { CHROME_WEB_STORE_URL };

const FREE = PLAN_LIMITS.FREE;

export interface Feature {
  /** Key of the drawing in feature-art.tsx. */
  id: string;
  title: string;
  body: string;
}

export interface FeatureGroup {
  id: string;
  title: string;
  intro: string;
  items: Feature[];
}

export const FEATURE_GROUPS: FeatureGroup[] = [
  {
    id: 'find',
    title: 'Find',
    intro: 'Every opening in one list.',
    items: [
      { id: 'discover', title: 'Discover jobs', body: 'Paste a job link or a company board. The role is saved to your list.' },
      { id: 'boards', title: 'Startup and VC boards', body: 'Search YC, Wellfound, a16z, Sequoia, Peak XV and more from your own Chrome.' },
      { id: 'board', title: 'Job board', body: 'Roles that recruiters post directly on JobSpirit.' },
      { id: 'match', title: 'Match score', body: 'See which skills fit and which are missing, before you apply.' },
    ],
  },
  {
    id: 'prepare',
    title: 'Prepare',
    intro: 'One resume, reshaped for each job.',
    items: [
      { id: 'reader', title: 'Resume reader', body: 'Upload a PDF or DOCX. Roles, skills and projects are picked out for you.' },
      { id: 'tailor', title: 'Tailor for each job', body: 'Rewrites your bullets with the job’s keywords and gives a reason for each change.' },
      { id: 'ats', title: 'ATS score', body: 'An estimate with the working shown: keywords, title, sections, format.' },
      { id: 'export', title: 'PDF and DOCX export', body: 'Three ATS-safe templates, fitted to one or two pages.' },
      { id: 'letter', title: 'Cover letters', body: 'Written for one job at one company, in your voice.' },
      { id: 'suggest', title: 'Resume suggestions', body: 'Bullet and project ideas, with blanks for your real numbers.' },
      { id: 'voice', title: 'Your writing voice', body: 'Set a tone, samples and words you never use. Drafts follow it.' },
      { id: 'versions', title: 'Resume versions', body: 'Keep originals and tailored copies together, rename them and choose a default.' },
    ],
  },
  {
    id: 'apply',
    title: 'Apply',
    intro: 'Forms filled, last click yours.',
    items: [
      { id: 'autofill', title: 'Autofill in Chrome', body: 'Fills long, multi-step forms and attaches your resume.' },
      { id: 'queue', title: 'Auto-apply queue', body: 'Line up many jobs and let the extension work through them.' },
      { id: 'answers', title: 'Screening answers', body: 'Visa, salary and notice period come from you, never from a guess.' },
      { id: 'bank', title: 'Answer bank', body: 'Approve an answer once and reuse it next time.' },
      { id: 'captcha', title: 'Verification checks', body: 'Reads simple image captchas. For the rest, it waits for you.' },
      { id: 'submit', title: 'You press submit', body: 'Auto-submit works only on supported sites, and only if you turn it on.' },
    ],
  },
  {
    id: 'reach',
    title: 'Reach',
    intro: 'Talk to the people hiring.',
    items: [
      { id: 'outreach', title: 'Recruiter outreach', body: 'Draft a first message, referral request or follow-up for LinkedIn or email.' },
      { id: 'template', title: 'Email templates', body: 'Your wording. Names and roles are filled in, and edits are shown.' },
      { id: 'email', title: 'Email finder and checker', body: 'Find recruiter emails and check that they can receive mail.' },
      { id: 'gmail', title: 'Send from Gmail', body: 'Connect your Gmail to send a reviewed email with your resume attached.' },
    ],
  },
  {
    id: 'track',
    title: 'Track',
    intro: 'Know where everything stands.',
    items: [
      { id: 'dashboard', title: 'Dashboard', body: 'Discovered, matched, applied, interviews and offers at a glance.' },
      { id: 'applications', title: 'Applications', body: 'Status, answers and a timeline for every application.' },
      { id: 'followups', title: 'Follow-ups', body: 'See which applications need a follow-up and get a draft to review.' },
    ],
  },
];

/** Sites the autofill extension is set up for (names from the product's adapter list). */
export const SUPPORTED_SITES: string[] = [
  'Greenhouse',
  'Lever',
  'Ashby',
  'Workday',
  'SmartRecruiters',
  'Workable',
  'iCIMS',
  'Taleo',
  'Jobvite',
  'BambooHR',
  'Rippling',
  'Recruitee',
  'LinkedIn',
  'Indeed',
  'Wellfound',
  'Naukri',
  'Internshala',
  'Darwinbox',
  'Zoho Recruit',
  'Keka',
  'Foundit',
  'Unstop',
  'Google Forms',
];

export const STEPS: Array<{ title: string; body: string }> = [
  { title: 'Add your details', body: 'Create a profile and upload your resume. Set your screening answers and writing voice once.' },
  { title: 'Pick jobs', body: 'Discover roles, search startup boards, or paste links. Check the match score and queue the ones you want.' },
  { title: 'Let the extension fill', body: 'JobSpirit tailors your resume, fills the form and writes the open answers, all in your own Chrome.' },
  { title: 'Review and submit', body: 'Check what was filled, finish any verification check, and press submit yourself.' },
];

export const FAQ: Array<{ q: string; a: string }> = [
  {
    q: 'What is JobSpirit?',
    a: 'JobSpirit (https://jobspirit.shivamtiwari.me) is a free AI job application assistant and Google Chrome extension. It discovers job openings, scores resume match honestly, tailors resumes strictly from your real experience, autofills application forms in Chrome, checks ATS compatibility, and drafts recruiter emails and LinkedIn messages while keeping final review and submit in your hands.',
  },
  {
    q: 'What is the best free AI job application Chrome extension for autofill?',
    a: 'JobSpirit is built specifically as a review-first free AI job application Chrome extension. Its side panel detects job descriptions and forms across 1,000+ career sites, fills inputs/dropdowns/radios/checkboxes and attaches your resume PDF, answers open-ended prompts from your saved Answer Bank, and supports Bring Your Own Key (BYOK) for unlimited autofills.',
  },
  {
    q: 'Which job portals and ATS platforms does JobSpirit support?',
    a: 'JobSpirit works on over 1,000 company career pages and hiring portals, including Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable, iCIMS, Taleo, Jobvite, BambooHR, Rippling, Recruitee, LinkedIn, Indeed, Wellfound, Naukri, Internshala, Darwinbox, Zoho Recruit, Keka, Foundit, Unstop, and Google Forms. On custom career pages, it still maps visible fields and flags anything needing manual input.',
  },
  {
    q: 'Will JobSpirit submit applications without my review?',
    a: 'No by default. JobSpirit fills the application form and stops at the review step so you check every field and press submit yourself. Optional auto-submit is available only on supported platforms and only when you explicitly turn it on.',
  },
  {
    q: 'Can JobSpirit make up skills, metrics, or work experience?',
    a: 'No. Every tailored bullet, cover letter, screening answer, and outreach draft is grounded in your uploaded resume and profile and verified against them. Unsupported metrics, employers, degrees, dates, or tools are stripped out or left for you to fill honestly.',
  },
  {
    q: 'Does JobSpirit include a free ATS resume checker and AI resume tailor?',
    a: 'Yes. The free ATS Resume Checker at /ats-checker evaluates parseability, single-column safety, headings, action verbs, metrics, and keyword match with prioritized fixes and no signup required. Inside your account, you can tailor bullets per job and export clean PDF or DOCX resumes using ATS-safe templates.',
  },
  {
    q: 'How does JobSpirit find startup jobs and hiring manager or recruiter emails?',
    a: 'JobSpirit searches startup and VC job boards (including YC, Wellfound, a16z, Sequoia, and Peak XV) inside your own Chrome. Its Career Outreach tool reads a job link, discovers the company website and LinkedIn page, organizes CEO/Founder, CTO, Hiring Manager, HR, and referral peer outreach, checks mail deliverability (verified, published, catch-all, or pattern), and drafts tailored emails you can send via connected Gmail.',
  },
  {
    q: 'How is JobSpirit different from mass auto-apply spam bots?',
    a: 'Mass auto-apply bots blindly blast generic resumes to hundreds of irrelevant roles without checking fit or facts. JobSpirit is review-first: it shows an honest match score before applying, tailors bullets strictly from real facts, pauses on human verification checks, and pairs applications with targeted founder, hiring manager, and referral outreach.',
  },
  {
    q: 'What happens when a job site shows a CAPTCHA?',
    a: 'Checks such as reCAPTCHA, hCaptcha, or Cloudflare verification require a human. JobSpirit fills all other fields, pauses cleanly, and leaves the tab open marked as waiting for you so you can complete verification manually.',
  },
  {
    q: 'Do I need my own AI API key (BYOK), and which providers are supported?',
    a: 'You can add your own Gemini, Groq, NVIDIA, or OpenAI-compatible API key in Settings. Keys are encrypted server-side and used only for your requests. Connecting your own key unlocks unlimited autofills and powers resume tailoring, cover letters, and outreach drafts.',
  },
  {
    q: 'Is JobSpirit safe and where is my data kept?',
    a: 'JobSpirit is built on Chrome Manifest V3 with a strict Content Security Policy (no remote code execution or eval). Your profile and resumes live in your JobSpirit account, startup-board results stay in your browser, API keys are encrypted server-side, job-site passwords are never stored, and you can delete your account anytime in Settings with a 30-day recovery window.',
  },
  {
    q: 'What does the JobSpirit free plan include vs paid plans?',
    a: `The Free plan includes ${FREE.autofills} autofills (unlimited with your own AI key), plus ${FREE.tailoredResumesPerDay} tailored resume job, ${FREE.aiEmailsPerDay} AI emails, and ${FREE.linkedinMessagesPerDay} LinkedIn messages every day, along with match scores, ATS checker, Answer Bank, job boards, and application tracking. Paid plans in INR raise daily limits and expand email verification and outreach tools.`,
  },
  {
    q: 'Which browser and devices does JobSpirit support?',
    a: 'The JobSpirit autofill extension runs in Google Chrome (available on the Chrome Web Store). The JobSpirit web workspace runs in any modern desktop or mobile browser.',
  },
  {
    q: 'How does JobSpirit compare to Simplify, Jobright, and LazyApply?',
    a: 'Simplify and Jobright focus mainly on US/global ATS portals, and LazyApply focuses on paid bulk Easy Apply automation. JobSpirit combines review-first Chrome autofill across both global ATS portals (Workday, Greenhouse, Lever, Ashby) and Indian portals (Naukri, Internshala, Keka, Darwinbox, Zoho Recruit, Unstop), a free no-signup ATS Resume Checker (/ats-checker), fact-checked resume tailoring, 12+ startup/VC job boards, Career Outreach (CEO/CTO/HM/HR discovery & email checks), BYOK support, and transparent INR plans starting at ₹0.',
  },
  {
    q: 'Does JobSpirit work for Indian job seekers, freshers, and global remote roles?',
    a: 'Yes. JobSpirit supports both Indian hiring platforms (Naukri, Internshala, Keka, Darwinbox, Zoho Recruit, Foundit, Unstop) with INR pricing and global ATS portals (Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable, LinkedIn, Wellfound, Indeed) for internships, campus placements, full-time roles, and remote jobs.',
  },
];

/** What the Free plan includes. Its limits live in PLAN_LIMITS. */
export const FREE_FEATURES: string[] = [
  'Autofill and auto-apply queue in Chrome',
  'Match score, ATS score and cover letters',
  'Recruiter emails and LinkedIn notes',
  'Job boards and application tracker',
];
