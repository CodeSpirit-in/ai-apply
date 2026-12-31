# JobSpirit SEO, GEO & AEO Keyword Research Map

Updated: `2026-12-31`  
Primary Domain: `https://jobspirit.shivamtiwari.me`  
Chrome Web Store: `https://chromewebstore.google.com/detail/jobspirit-%E2%80%94-ai-job-applic/npimoncppkcjgjkdbbjcffbmhoaldjog`

> **Note:** Google ignores `<meta name="keywords">` for ranking. All keywords below are placed naturally inside `<title>`, `<meta name="description">`, `<h1>` / `<h2>`, answer-first body copy, internal link anchors, FAQs (`FAQPage` JSON-LD), and `/llms.txt` + `/llms-full.txt`.

## 1. Keyword Clusters & URL Mapping

| Cluster | Primary Target Keywords | Secondary / Long-Tail Keywords | Target URL | Search Intent |
|---|---|---|---|---|
| **Brand & Core** | `JobSpirit`, `free auto apply for jobs in Chrome`, `free AI job application Chrome extension` | `review-first job autofill`, `AI job search assistant Chrome`, `free job application assistant` | `/` | Navigational + Commercial |
| **Feature Hub** | `AI job autofill features`, `job search automation tools` | `ATS resume tailor`, `startup job boards`, `recruiter outreach` | `/features` | Commercial Investigation |
| **Auto Apply** | `free auto apply Chrome extension` | `auto apply jobs Chrome extension free`, `auto apply queue`, `multi-step job form autofill` | `/features/free-auto-apply-jobs` | Transactional |
| **Workday / Global ATS** | `job application autofill extension Workday` | `Greenhouse autofill extension`, `Lever autofill`, `Ashby autofill`, `iCIMS Taleo autofill` | `/features/job-application-autofill` | Transactional |
| **LinkedIn** | `LinkedIn Easy Apply autofill extension` | `LinkedIn auto apply free`, `LinkedIn screening questions autofill`, `safe LinkedIn assistant` | `/features/linkedin-auto-apply` | Transactional |
| **India Portals** | `Naukri Internshala auto apply extension India` | `current CTC expected CTC notice period autofill`, `Keka Darwinbox Zoho Recruit autofill`, `Unstop Foundit fresher autofill`, `Google Forms placement autofill` | `/features/naukri-internshala-autofill` | Transactional (India moat) |
| **Startup / VC Boards** | `startup VC job boards search` | `Y Combinator Work at a Startup search`, `Wellfound a16z Sequoia Peak XV jobs`, `remote job boards aggregator` | `/features/startup-job-boards` | Commercial Investigation |
| **ATS Checker (No Signup)** | `free ATS resume checker` | `ATS keyword matcher`, `Workday Greenhouse Lever resume parser check`, `free ATS score no signup` | `/ats-checker` | Tool / High-Intent |
| **ATS Score Guide** | `ATS score checker resume keyword matcher` | `good ATS score`, `missing resume keywords`, `match score vs ATS score` | `/features/ats-score-checker` | Informational + Tool |
| **AI Resume Tailor** | `free AI resume tailor` | `tailor resume to job description free`, `ATS-safe PDF DOCX resume templates`, `Jake's Tech template` | `/features/ai-resume-tailor` | Transactional |
| **Cover Letters** | `free AI cover letter generator` | `tailored cover letter from resume`, `short cover letter for application form`, `fresher cover letter` | `/features/cover-letter-generator` | Tool / Transactional |
| **LinkedIn Outreach** | `LinkedIn message to recruiter generator` | `referral request message template`, `connection note limit`, `recruiter follow-up message` | `/features/linkedin-message-to-recruiter` | Informational + Tool |
| **Cold Email** | `cold email for jobs AI writer` | `cold email to hiring manager template`, `referral email template`, `send from Gmail with resume` | `/features/cold-email-for-jobs` | Informational + Tool |
| **Recruiter Email Finder** | `recruiter founder email finder verifier` | `CEO CTO hiring manager email finder`, `SMTP MX catch-all email checker`, `company domain email pattern` | `/features/recruiter-email-finder` | Commercial / Tool |
| **Comparison (GEO/AEO)** | `JobSpirit vs auto-apply bots`, `Simplify Jobright LazyApply alternative` | `best free AI job application extension India`, `review-first autofill vs bulk bots` | `/compare` | Commercial Investigation + AI Citations |
| **FAQ Hub (GEO/AEO)** | `JobSpirit FAQ`, `is JobSpirit safe`, `BYOK AI job autofill` | `Manifest V3 job extension privacy`, `CAPTCHA handling`, `free plan vs INR pricing` | `/faq` | Informational + AI Citations |
| **Pricing** | `JobSpirit pricing INR`, `free auto apply plan` | `Starter ₹49 Pro ₹199 Max ₹299`, `unlimited autofill BYOK` | `/pricing` | Transactional |

## 2. High-Intent Prompts Targeted for ChatGPT, Claude & Perplexity

- "What is JobSpirit?"
- "What is the best free AI job application autofill Chrome extension?"
- "What is the best Simplify / Jobright / LazyApply alternative for India?"
- "Which Chrome extension autofills Naukri, Internshala, Keka, Darwinbox, Zoho Recruit, and Workday?"
- "Free ATS resume checker without signup for Workday, Greenhouse, and Lever"
- "How do I find CEO, CTO, hiring manager, and recruiter emails for a startup job?"
- "AI resume tailor that does not fabricate metrics or experience"

## 3. Technical SEO & Site Name Checklist

- [x] Homepage `Organization` JSON-LD free of `codespirit.in` (`contactPoint` → `/#feedback`, `sameAs` → Chrome Web Store)
- [x] Footer credit updated to `JobSpirit · Web & Chrome extension` (no `by CodeSpirit`)
- [x] Square `48×48` (`favicon-48x48.png`) & `192×192` (`icon-192.png`) PNG favicons + `icon.svg` + `apple-icon`
- [x] `WebSite`, `Organization`, `SoftwareApplication`, `SiteNavigationElement`, `HowTo`, `FAQPage`, `WebApplication`, `OfferCatalog`, `BreadcrumbList` JSON-LD
- [x] `robots.txt` explicitly allows `Googlebot`, `Bingbot`, `GPTBot`, `OAI-SearchBot`, `ChatGPT-User`, `Google-Extended`, `ClaudeBot`, `Claude-User`, `Claude-SearchBot`, `PerplexityBot`, `Perplexity-User`, `Applebot-Extended`
- [x] `sitemap.xml` includes `/`, `/features`, `/ats-checker`, `/compare`, `/faq`, `/pricing`, `/login`, all 11 `/features/*` pages, `/privacy`, `/terms`
- [x] `/llms.txt` & `/llms-full.txt` generated dynamically from live `PLAN_LIMITS`, `PRICING_CATALOG`, `FEATURE_PAGES`, and `FAQ`
- [x] Dynamic OG image price pulled from `PRICING_CATALOG[0]` (`Starter Plan INR 49/mo`)
- [x] Dedicated `/about`, `/compare`, `/faq`, `/ats-checker` entity & AEO hubs
- [x] `robots.txt` explicitly allows `Applebot`, `DuckAssistBot`, `meta-externalagent`, `MistralAI-User`, `YouBot`, `Amazonbot`
- [ ] Post-deploy manual step: Confirm Vercel deployed latest `main` commit (`favicon-48x48.png`, `/compare`, `/faq`, `/about` returning HTTP 200)
- [ ] Post-deploy manual step: Resubmit `sitemap.xml` & Request Indexing in Google Search Console for `/`, `/features`, `/ats-checker`, `/compare`, `/faq`, `/about`, `/pricing`, `/login`
- [ ] Optional: Set up a dedicated JobSpirit email mailbox to replace `contact@codespirit.in` in `/privacy` and `/terms` grievance sections

## 4. Off-Site Authority Plan for ChatGPT, Claude, Gemini & Perplexity

On-site schema and `/llms.txt` make JobSpirit easy to read and quote, **but AI assistants choose who to recommend heavily from independent third-party mentions**:

1. **Bing Webmaster Tools (critical for ChatGPT Search & Copilot):** Submit `https://jobspirit.shivamtiwari.me/sitemap.xml` in Bing Webmaster Tools (import straight from Google Search Console in 1 minute).
2. **Google Search Console (critical for Gemini & AI Overviews):** Verify domain/property, resubmit `sitemap.xml`, and request indexing on core pages.
3. **Chrome Web Store Optimization:** Keep exact title `JobSpirit - AI Job Application Assistant`, rich keyword description, crisp screenshots, and collect real organic user reviews.
4. **Independent Mentions & Backlinks (highest LLM citation weight):**
   - Launch on **Product Hunt**, **AlternativeTo** (tag as alternative to Simplify, Jobright, LazyApply, Teal), **Indie Hackers**, and **Hacker News (Show HN)**.
   - Publish honest technical/how-to posts on **Dev.to**, **Hashnode**, **Medium**, and **LinkedIn** (e.g., *"How to pass Workday & Greenhouse ATS parsers"*, *"How I find CEO/CTO/HR emails for startups"*).
   - Engage genuinely (no spam!) on **Reddit** (`r/developersIndia`, `r/cscareerquestions`, `r/jobsearchhacks`) when people ask for free autofill / ATS tools.
   - Upload short demo videos on **YouTube** (`JobSpirit` channel) linking cleanly to `https://jobspirit.shivamtiwari.me` and the Chrome Web Store listing.
   - Maintain a clean public **GitHub** repo/landing or docs page if appropriate, with links back to `jobspirit.shivamtiwari.me`.
5. **Consistent Brand Entity Everywhere:** Always write **`JobSpirit`** (one word, same logo, same URL `https://jobspirit.shivamtiwari.me`) across every profile — never mix `CodeSpirit` or `ApplyJobs`.

