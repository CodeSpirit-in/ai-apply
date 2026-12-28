-- Backfill title search and role categories for existing jobs using the job-roles.ts taxonomy at this migration.
ALTER TABLE "jobs"
  ADD COLUMN "search_title" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "role_category" TEXT;

WITH normalized_jobs AS (
  SELECT id, ' ' || btrim(regexp_replace(lower(title COLLATE "C"), '[^a-z0-9]+', ' ', 'g')) || ' ' AS title
  FROM "jobs"
)
UPDATE "jobs" AS job
SET search_title = normalized.title,
    role_category = CASE
      WHEN normalized.title LIKE ANY (ARRAY['% software development engineer in test %']) THEN 'QA'
      WHEN normalized.title LIKE ANY (ARRAY['% mobile software engineering %', '% mobile software engineer %', '% mobile app developer %']) THEN 'MOBILE'
      WHEN normalized.title LIKE ANY (ARRAY['% natural language processing %']) THEN 'AI_ML'
      WHEN normalized.title LIKE ANY (ARRAY['% product data analyst %']) THEN 'PRODUCT_ANALYTICS'
      WHEN normalized.title LIKE ANY (ARRAY['% head of product %', '% director of product %', '% technical product manager %']) THEN 'PRODUCT'
      WHEN normalized.title LIKE ANY (ARRAY['% learning and development %']) THEN 'PEOPLE'
      WHEN normalized.title LIKE ANY (ARRAY['% chief of staff %', '% founder s office %']) THEN 'STRATEGY'
      WHEN normalized.title LIKE ANY (ARRAY['% android developer %', '% ios developer %', '% react native %', '% swift developer %', '% kotlin developer %']) THEN 'MOBILE'
      WHEN normalized.title LIKE ANY (ARRAY['% cyber security %', '% information security %', '% application security %', '% cloud security %', '% security engineer %', '% security engineering %', '% security analyst %', '% security operations %', '% security architect %', '% soc analyst %', '% penetration tester %']) THEN 'SECURITY'
      WHEN normalized.title LIKE ANY (ARRAY['% dev ops %', '% site reliability %', '% cloud infrastructure %', '% cloud engineer %', '% cloud engineering %', '% cloud architect %', '% platform engineer %', '% platform engineering %', '% systems engineer %', '% build engineer %', '% release engineer %']) THEN 'INFRASTRUCTURE'
      WHEN normalized.title LIKE ANY (ARRAY['% quality assurance %', '% software test %', '% software testing %', '% test engineer %', '% test engineering %', '% test automation %', '% automation tester %', '% software tester %', '% quality engineer %']) THEN 'QA'
      WHEN normalized.title LIKE ANY (ARRAY['% electronics engineer %']) THEN 'HARDWARE'
      WHEN normalized.title LIKE ANY (ARRAY['% technical support %', '% it support %', '% help desk %', '% service desk %', '% systems administrator %', '% system administrator %', '% network engineer %', '% network administrator %', '% desktop support %', '% it specialist %', '% it intern %']) THEN 'IT_SUPPORT'
      WHEN normalized.title LIKE ANY (ARRAY['% artificial intelligence %', '% machine learning %', '% deep learning %', '% gen ai %', '% generative ai %', '% computer vision %', '% applied scientist %', '% applied science %']) THEN 'AI_ML'
      WHEN normalized.title LIKE ANY (ARRAY['% data science %', '% data scientist %', '% decision scientist %', '% statistical scientist %', '% quantitative researcher %']) THEN 'DATA_SCIENCE'
      WHEN normalized.title LIKE ANY (ARRAY['% data engineer %', '% data engineering %', '% analytics engineer %', '% analytics engineering %', '% data platform %', '% data warehouse %', '% etl developer %', '% etl engineer %', '% database engineer %', '% database administrator %']) THEN 'DATA_ENGINEERING'
      WHEN normalized.title LIKE ANY (ARRAY['% product analyst %', '% product analytics %', '% product insights %', '% growth analyst %', '% growth analytics %', '% user insights %', '% experimentation analyst %']) THEN 'PRODUCT_ANALYTICS'
      WHEN normalized.title LIKE ANY (ARRAY['% product design %', '% product designer %', '% ui designer %', '% ui design %', '% user experience %', '% interface designer %', '% interaction design %', '% interaction designer %', '% graphic designer %', '% graphic design %', '% visual designer %', '% design intern %', '% design researcher %', '% design engineer %']) THEN 'DESIGN'
      WHEN normalized.title LIKE ANY (ARRAY['% product management %', '% product manager %', '% product owner %', '% product lead %', '% product director %', '% product intern %', '% pm intern %']) THEN 'PRODUCT'
      WHEN normalized.title LIKE ANY (ARRAY['% data analyst %', '% data analytics %', '% business intelligence %', '% bi analyst %', '% bi developer %', '% reporting analyst %', '% business reporting %', '% analytics analyst %', '% analytics intern %', '% analytics manager %', '% sql analyst %', '% insights analyst %']) THEN 'DATA_ANALYTICS'
      WHEN normalized.title LIKE ANY (ARRAY['% software engineer %', '% software engineering %', '% software developer %', '% software development %', '% back end %', '% front end %', '% full stack %', '% web developer %', '% web engineer %', '% application developer %', '% game developer %', '% software architect %', '% developer intern %', '% engineering manager %']) THEN 'SOFTWARE'
      WHEN normalized.title LIKE ANY (ARRAY['% business development %', '% account executive %', '% account manager %', '% revenue operations %', '% partnership manager %', '% partnerships manager %', '% pre sales %']) THEN 'SALES'
      WHEN normalized.title LIKE ANY (ARRAY['% customer success %', '% customer support %', '% customer service %', '% client success %', '% client service %', '% customer experience %', '% customer onboarding %', '% implementation specialist %']) THEN 'CUSTOMER_SUCCESS'
      WHEN normalized.title LIKE ANY (ARRAY['% content writer %', '% content strategist %', '% content editor %', '% social media %', '% public relations %', '% brand manager %', '% growth manager %', '% community manager %']) THEN 'MARKETING'
      WHEN normalized.title LIKE ANY (ARRAY['% human resources %', '% talent acquisition %', '% people operations %', '% people partner %', '% people intern %', '% total rewards %']) THEN 'PEOPLE'
      WHEN normalized.title LIKE ANY (ARRAY['% investment analyst %', '% investment banking %', '% credit analyst %', '% corporate tax %', '% tax intern %', '% fp a %']) THEN 'FINANCE'
      WHEN normalized.title LIKE ANY (ARRAY['% risk analyst %', '% risk manager %', '% regulatory affairs %', '% privacy officer %']) THEN 'LEGAL'
      WHEN normalized.title LIKE ANY (ARRAY['% supply chain %', '% sourcing manager %', '% distribution manager %']) THEN 'SUPPLY_CHAIN'
      WHEN normalized.title LIKE ANY (ARRAY['% business analyst %', '% business analysis %', '% founders office %']) THEN 'STRATEGY'
      WHEN normalized.title LIKE ANY (ARRAY['% project management %', '% project manager %', '% project coordinator %', '% program management %', '% programme management %', '% program manager %', '% programme manager %', '% administrative assistant %', '% office manager %']) THEN 'OPERATIONS'
      WHEN normalized.title LIKE ANY (ARRAY['% lab technician %', '% research associate %', '% research scientist %']) THEN 'HEALTH_SCIENCE'
      WHEN normalized.title LIKE ANY (ARRAY['% mechanical engineer %', '% mechanical engineering %', '% civil engineer %', '% civil engineering %', '% electrical engineer %', '% electrical engineering %', '% chemical engineer %', '% industrial engineer %', '% field engineer %', '% production engineer %']) THEN 'INDUSTRIAL'
      WHEN normalized.title LIKE ANY (ARRAY['% instructional designer %', '% academic advisor %']) THEN 'EDUCATION'
      WHEN normalized.title LIKE ANY (ARRAY['% mobile %', '% android %', '% ios %', '% flutter %']) THEN 'MOBILE'
      WHEN normalized.title LIKE ANY (ARRAY['% cybersecurity %', '% appsec %', '% devsecops %', '% infosec %']) THEN 'SECURITY'
      WHEN normalized.title LIKE ANY (ARRAY['% devops %', '% sre %', '% infrastructure %']) THEN 'INFRASTRUCTURE'
      WHEN normalized.title LIKE ANY (ARRAY['% qa %', '% sdet %']) THEN 'QA'
      WHEN normalized.title LIKE ANY (ARRAY['% embedded %', '% firmware %', '% bios %', '% hardware %', '% robotics %', '% semiconductor %', '% fpga %', '% vlsi %', '% asic %', '% mechatronics %']) THEN 'HARDWARE'
      WHEN normalized.title LIKE ANY (ARRAY['% helpdesk %']) THEN 'IT_SUPPORT'
      WHEN normalized.title LIKE ANY (ARRAY['% ai %', '% ml %', '% llm %', '% genai %', '% nlp %']) THEN 'AI_ML'
      WHEN normalized.title LIKE ANY (ARRAY['% statistician %']) THEN 'DATA_SCIENCE'
      WHEN normalized.title LIKE ANY (ARRAY['% ux %']) THEN 'DESIGN'
      WHEN normalized.title LIKE ANY (ARRAY['% apm %']) THEN 'PRODUCT'
      WHEN normalized.title LIKE ANY (ARRAY['% programmer %', '% sde %', '% swe %', '% backend %', '% frontend %', '% fullstack %']) THEN 'SOFTWARE'
      WHEN normalized.title LIKE ANY (ARRAY['% sales %', '% sdr %', '% bdr %']) THEN 'SALES'
      WHEN normalized.title LIKE ANY (ARRAY['% marketing %', '% seo %', '% sem %', '% copywriter %', '% communications %']) THEN 'MARKETING'
      WHEN normalized.title LIKE ANY (ARRAY['% hr %', '% hrbp %', '% recruiter %', '% recruiting %', '% recruitment %']) THEN 'PEOPLE'
      WHEN normalized.title LIKE ANY (ARRAY['% finance %', '% financial %', '% accountant %', '% accounting %', '% bookkeeper %', '% auditor %', '% treasury %', '% fpa %', '% payroll %']) THEN 'FINANCE'
      WHEN normalized.title LIKE ANY (ARRAY['% legal %', '% lawyer %', '% attorney %', '% paralegal %', '% counsel %', '% compliance %']) THEN 'LEGAL'
      WHEN normalized.title LIKE ANY (ARRAY['% logistics %', '% procurement %', '% warehouse %', '% inventory %', '% fulfillment %']) THEN 'SUPPLY_CHAIN'
      WHEN normalized.title LIKE ANY (ARRAY['% consulting %', '% consultant %', '% strategy %']) THEN 'STRATEGY'
      WHEN normalized.title LIKE ANY (ARRAY['% operations %', '% pmo %']) THEN 'OPERATIONS'
      WHEN normalized.title LIKE ANY (ARRAY['% nurse %', '% nursing %', '% physician %', '% pharmacist %', '% clinical %', '% healthcare %', '% medical %', '% biotech %', '% biologist %', '% chemist %']) THEN 'HEALTH_SCIENCE'
      WHEN normalized.title LIKE ANY (ARRAY['% manufacturing %', '% construction %']) THEN 'INDUSTRIAL'
      WHEN normalized.title LIKE ANY (ARRAY['% teacher %', '% teaching %', '% educator %', '% lecturer %', '% instructor %', '% tutor %', '% curriculum %']) THEN 'EDUCATION'
    END
FROM normalized_jobs AS normalized
WHERE job.id = normalized.id;

CREATE INDEX "jobs_role_category_is_board_active_idx" ON "jobs"("role_category", "is_board_active");
