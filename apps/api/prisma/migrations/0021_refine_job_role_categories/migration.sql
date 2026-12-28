-- Refresh stored role categories using the title rules and structured ATS metadata at this migration.
WITH role_team(name, category) AS (
  VALUES
    (' engineering ', 'SOFTWARE'),
    (' software ', 'SOFTWARE'),
    (' software engineering ', 'SOFTWARE'),
    (' product engineering ', 'SOFTWARE'),
    (' research and development ', 'SOFTWARE'),
    (' mobile ', 'MOBILE'),
    (' mobile engineering ', 'MOBILE'),
    (' mobile development ', 'MOBILE'),
    (' ios ', 'MOBILE'),
    (' android ', 'MOBILE'),
    (' security ', 'SECURITY'),
    (' information security ', 'SECURITY'),
    (' cybersecurity ', 'SECURITY'),
    (' trust and security ', 'SECURITY'),
    (' infrastructure ', 'INFRASTRUCTURE'),
    (' platform infrastructure ', 'INFRASTRUCTURE'),
    (' site reliability ', 'INFRASTRUCTURE'),
    (' devops ', 'INFRASTRUCTURE'),
    (' cloud infrastructure ', 'INFRASTRUCTURE'),
    (' quality assurance ', 'QA'),
    (' qa ', 'QA'),
    (' test engineering ', 'QA'),
    (' software quality ', 'QA'),
    (' hardware ', 'HARDWARE'),
    (' hardware engineering ', 'HARDWARE'),
    (' embedded systems ', 'HARDWARE'),
    (' firmware ', 'HARDWARE'),
    (' robotics ', 'HARDWARE'),
    (' it ', 'IT_SUPPORT'),
    (' information technology ', 'IT_SUPPORT'),
    (' technical support ', 'IT_SUPPORT'),
    (' it support ', 'IT_SUPPORT'),
    (' ai ', 'AI_ML'),
    (' applied ai ', 'AI_ML'),
    (' machine learning ', 'AI_ML'),
    (' ai research ', 'AI_ML'),
    (' ml engineering ', 'AI_ML'),
    (' data science ', 'DATA_SCIENCE'),
    (' decision science ', 'DATA_SCIENCE'),
    (' applied science ', 'DATA_SCIENCE'),
    (' data engineering ', 'DATA_ENGINEERING'),
    (' data platform ', 'DATA_ENGINEERING'),
    (' analytics ', 'DATA_ANALYTICS'),
    (' data analytics ', 'DATA_ANALYTICS'),
    (' business intelligence ', 'DATA_ANALYTICS'),
    (' product analytics ', 'PRODUCT_ANALYTICS'),
    (' growth analytics ', 'PRODUCT_ANALYTICS'),
    (' product ', 'PRODUCT'),
    (' product management ', 'PRODUCT'),
    (' design ', 'DESIGN'),
    (' product design ', 'DESIGN'),
    (' user experience ', 'DESIGN'),
    (' creative studio ', 'DESIGN'),
    (' creative ', 'DESIGN'),
    (' sales ', 'SALES'),
    (' sales engineering ', 'SALES'),
    (' solutions engineering ', 'SALES'),
    (' pre sales ', 'SALES'),
    (' business development ', 'SALES'),
    (' partnerships ', 'SALES'),
    (' customer success ', 'CUSTOMER_SUCCESS'),
    (' customer experience ', 'CUSTOMER_SUCCESS'),
    (' customer support ', 'CUSTOMER_SUCCESS'),
    (' client services ', 'CUSTOMER_SUCCESS'),
    (' marketing ', 'MARKETING'),
    (' communications ', 'MARKETING'),
    (' developer relations ', 'MARKETING'),
    (' brand ', 'MARKETING'),
    (' people ', 'PEOPLE'),
    (' human resources ', 'PEOPLE'),
    (' hr ', 'PEOPLE'),
    (' talent acquisition ', 'PEOPLE'),
    (' recruiting ', 'PEOPLE'),
    (' people and culture ', 'PEOPLE'),
    (' finance ', 'FINANCE'),
    (' accounting ', 'FINANCE'),
    (' tax ', 'FINANCE'),
    (' treasury ', 'FINANCE'),
    (' strategic finance ', 'FINANCE'),
    (' legal ', 'LEGAL'),
    (' compliance ', 'LEGAL'),
    (' risk ', 'LEGAL'),
    (' supply chain ', 'SUPPLY_CHAIN'),
    (' logistics ', 'SUPPLY_CHAIN'),
    (' procurement ', 'SUPPLY_CHAIN'),
    (' distribution ', 'SUPPLY_CHAIN'),
    (' strategy ', 'STRATEGY'),
    (' business strategy ', 'STRATEGY'),
    (' consulting ', 'STRATEGY'),
    (' operations ', 'OPERATIONS'),
    (' business operations ', 'OPERATIONS'),
    (' program management ', 'OPERATIONS'),
    (' administration ', 'OPERATIONS'),
    (' healthcare ', 'HEALTH_SCIENCE'),
    (' clinical ', 'HEALTH_SCIENCE'),
    (' clinical operations ', 'HEALTH_SCIENCE'),
    (' life sciences ', 'HEALTH_SCIENCE'),
    (' manufacturing ', 'INDUSTRIAL'),
    (' mechanical engineering ', 'INDUSTRIAL'),
    (' civil engineering ', 'INDUSTRIAL'),
    (' electrical engineering ', 'INDUSTRIAL'),
    (' industrial engineering ', 'INDUSTRIAL'),
    (' education ', 'EDUCATION'),
    (' academic ', 'EDUCATION'),
    (' curriculum ', 'EDUCATION'),
    (' instructional design ', 'EDUCATION')
), normalized AS (
  SELECT id,
    ' ' || btrim(regexp_replace(lower(title COLLATE "C"), '[^a-z0-9]+', ' ', 'g')) || ' ' AS title,
    ' ' || btrim(regexp_replace(lower((metadata->>'team') COLLATE "C"), '[^a-z0-9]+', ' ', 'g')) || ' ' AS team,
    ' ' || btrim(regexp_replace(lower((metadata->>'department') COLLATE "C"), '[^a-z0-9]+', ' ', 'g')) || ' ' AS department
  FROM "jobs"
), title_matches AS (
  SELECT normalized.*, CASE
    WHEN normalized.title LIKE ANY (ARRAY['% software development engineer in test %', '% software engineer in test %', '% software engineering in test %']) THEN 'QA'
    WHEN normalized.title LIKE ANY (ARRAY['% mobile software engineering %', '% mobile software engineer %', '% mobile app developer %', '% android software engineer %', '% android software engineering %', '% ios software engineer %', '% ios software engineering %']) THEN 'MOBILE'
    WHEN normalized.title LIKE ANY (ARRAY['% cyber incident response %', '% security incident response %']) THEN 'SECURITY'
    WHEN normalized.title LIKE ANY (ARRAY['% software test engineer %']) THEN 'QA'
    WHEN normalized.title LIKE ANY (ARRAY['% embedded software engineer %', '% embedded software engineering %', '% firmware software engineer %', '% robotics software engineer %', '% embedded systems engineer %']) THEN 'HARDWARE'
    WHEN normalized.title LIKE ANY (ARRAY['% natural language processing %', '% large language model %', '% large language models %']) THEN 'AI_ML'
    WHEN normalized.title LIKE ANY (ARRAY['% product data analyst %']) THEN 'PRODUCT_ANALYTICS'
    WHEN normalized.title LIKE ANY (ARRAY['% head of product %', '% director of product %', '% technical product manager %']) THEN 'PRODUCT'
    WHEN normalized.title LIKE ANY (ARRAY['% business intelligence engineer %']) THEN 'DATA_ANALYTICS'
    WHEN normalized.title LIKE ANY (ARRAY['% c sharp developer %', '% node js developer %']) THEN 'SOFTWARE'
    WHEN normalized.title LIKE ANY (ARRAY['% pre sales engineer %']) THEN 'SALES'
    WHEN normalized.title LIKE ANY (ARRAY['% product support specialist %', '% product support engineer %']) THEN 'CUSTOMER_SUCCESS'
    WHEN normalized.title LIKE ANY (ARRAY['% learning and development %', '% people and culture %', '% human resources generalist %']) THEN 'PEOPLE'
    WHEN normalized.title LIKE ANY (ARRAY['% chief of staff %', '% founder s office %']) THEN 'STRATEGY'
    WHEN normalized.title LIKE ANY (ARRAY['% mechanical design engineer %', '% civil site engineer %', '% electrical design engineer %', '% manufacturing quality engineer %', '% manufacturing quality assurance %']) THEN 'INDUSTRIAL'
    WHEN normalized.title LIKE ANY (ARRAY['% instructional design specialist %']) THEN 'EDUCATION'
    WHEN normalized.title LIKE ANY (ARRAY['% android developer %', '% ios developer %', '% react native %', '% swift developer %', '% kotlin developer %']) THEN 'MOBILE'
    WHEN normalized.title LIKE ANY (ARRAY['% cyber security %', '% information security %', '% application security %', '% cloud security %', '% security engineer %', '% security engineering %', '% security analyst %', '% security operations %', '% security architect %', '% soc analyst %', '% penetration tester %', '% threat intelligence %', '% detection engineer %']) THEN 'SECURITY'
    WHEN normalized.title LIKE ANY (ARRAY['% dev ops %', '% site reliability %', '% cloud infrastructure %', '% cloud engineer %', '% cloud engineering %', '% cloud architect %', '% platform engineer %', '% platform engineering %', '% systems engineer %', '% build engineer %', '% release engineer %']) THEN 'INFRASTRUCTURE'
    WHEN normalized.title LIKE ANY (ARRAY['% quality assurance %', '% software test %', '% software testing %', '% test engineer %', '% test engineering %', '% test automation %', '% automation tester %', '% software tester %', '% quality engineer %']) THEN 'QA'
    WHEN normalized.title LIKE ANY (ARRAY['% electronics engineer %']) THEN 'HARDWARE'
    WHEN normalized.title LIKE ANY (ARRAY['% technical support %', '% it support %', '% help desk %', '% service desk %', '% systems administrator %', '% system administrator %', '% network engineer %', '% network administrator %', '% desktop support %', '% it specialist %', '% it intern %']) THEN 'IT_SUPPORT'
    WHEN normalized.title LIKE ANY (ARRAY['% artificial intelligence %', '% machine learning %', '% deep learning %', '% gen ai %', '% generative ai %', '% computer vision %', '% applied scientist %', '% applied science %', '% ml ops %']) THEN 'AI_ML'
    WHEN normalized.title LIKE ANY (ARRAY['% data science %', '% data scientist %', '% decision scientist %', '% statistical scientist %', '% quantitative researcher %']) THEN 'DATA_SCIENCE'
    WHEN normalized.title LIKE ANY (ARRAY['% data engineer %', '% data engineering %', '% analytics engineer %', '% analytics engineering %', '% data platform %', '% data warehouse %', '% etl developer %', '% etl engineer %', '% database engineer %', '% database administrator %', '% data architect %', '% data architecture %']) THEN 'DATA_ENGINEERING'
    WHEN normalized.title LIKE ANY (ARRAY['% product analyst %', '% product analytics %', '% product insights %', '% growth analyst %', '% growth analytics %', '% user insights %', '% experimentation analyst %']) THEN 'PRODUCT_ANALYTICS'
    WHEN normalized.title LIKE ANY (ARRAY['% product design %', '% product designer %', '% ui designer %', '% ui design %', '% user experience %', '% interface designer %', '% interaction design %', '% interaction designer %', '% graphic designer %', '% graphic design %', '% visual designer %', '% design intern %', '% design researcher %', '% design engineer %', '% content designer %', '% production designer %', '% brand designer %', '% user researcher %']) THEN 'DESIGN'
    WHEN normalized.title LIKE ANY (ARRAY['% product management %', '% product manager %', '% product owner %', '% product lead %', '% product director %', '% product intern %', '% pm intern %']) THEN 'PRODUCT'
    WHEN normalized.title LIKE ANY (ARRAY['% data analyst %', '% data analytics %', '% business intelligence %', '% bi analyst %', '% bi developer %', '% reporting analyst %', '% business reporting %', '% analytics analyst %', '% analytics intern %', '% analytics manager %', '% sql analyst %', '% insights analyst %', '% bi engineer %']) THEN 'DATA_ANALYTICS'
    WHEN normalized.title LIKE ANY (ARRAY['% software engineer %', '% software engineering %', '% software developer %', '% software development %', '% back end %', '% front end %', '% full stack %', '% web developer %', '% web engineer %', '% application developer %', '% game developer %', '% software architect %', '% developer intern %', '% engineering manager %', '% java developer %', '% java engineer %', '% net developer %', '% net engineer %', '% python developer %', '% python engineer %', '% golang developer %', '% php developer %', '% ruby developer %', '% javascript developer %', '% typescript developer %', '% react developer %', '% angular developer %']) THEN 'SOFTWARE'
    WHEN normalized.title LIKE ANY (ARRAY['% business development %', '% account executive %', '% account manager %', '% revenue operations %', '% partnership manager %', '% partnerships manager %', '% pre sales %', '% sales engineer %', '% presales engineer %']) THEN 'SALES'
    WHEN normalized.title LIKE ANY (ARRAY['% customer success %', '% customer support %', '% customer service %', '% client success %', '% client service %', '% customer experience %', '% customer onboarding %', '% implementation specialist %']) THEN 'CUSTOMER_SUCCESS'
    WHEN normalized.title LIKE ANY (ARRAY['% content writer %', '% content strategist %', '% content editor %', '% social media %', '% public relations %', '% brand manager %', '% growth manager %', '% community manager %', '% developer relations %', '% technical writer %', '% technical writing %']) THEN 'MARKETING'
    WHEN normalized.title LIKE ANY (ARRAY['% human resources %', '% talent acquisition %', '% people operations %', '% people partner %', '% people intern %', '% total rewards %', '% people culture %']) THEN 'PEOPLE'
    WHEN normalized.title LIKE ANY (ARRAY['% investment analyst %', '% investment banking %', '% credit analyst %', '% corporate tax %', '% tax intern %', '% fp a %', '% tax associate %', '% tax analyst %', '% internal audit %']) THEN 'FINANCE'
    WHEN normalized.title LIKE ANY (ARRAY['% risk analyst %', '% risk manager %', '% regulatory affairs %', '% privacy officer %']) THEN 'LEGAL'
    WHEN normalized.title LIKE ANY (ARRAY['% supply chain %', '% sourcing manager %', '% distribution manager %', '% demand planner %', '% supply planner %', '% demand planning %', '% supply planning %']) THEN 'SUPPLY_CHAIN'
    WHEN normalized.title LIKE ANY (ARRAY['% business analyst %', '% business analysis %', '% founders office %']) THEN 'STRATEGY'
    WHEN normalized.title LIKE ANY (ARRAY['% project management %', '% project manager %', '% project coordinator %', '% program management %', '% programme management %', '% program manager %', '% programme manager %', '% administrative assistant %', '% office manager %', '% deal desk %', '% executive assistant %']) THEN 'OPERATIONS'
    WHEN normalized.title LIKE ANY (ARRAY['% lab technician %', '% research associate %', '% research scientist %']) THEN 'HEALTH_SCIENCE'
    WHEN normalized.title LIKE ANY (ARRAY['% mechanical engineer %', '% mechanical engineering %', '% civil engineer %', '% civil engineering %', '% electrical engineer %', '% electrical engineering %', '% chemical engineer %', '% industrial engineer %', '% field engineer %', '% production engineer %']) THEN 'INDUSTRIAL'
    WHEN normalized.title LIKE ANY (ARRAY['% instructional designer %', '% academic advisor %', '% instructional design %']) THEN 'EDUCATION'
    WHEN normalized.title LIKE ANY (ARRAY['% mobile %', '% android %', '% ios %', '% flutter %']) THEN 'MOBILE'
    WHEN normalized.title LIKE ANY (ARRAY['% cybersecurity %', '% appsec %', '% devsecops %', '% infosec %']) THEN 'SECURITY'
    WHEN normalized.title LIKE ANY (ARRAY['% devops %', '% sre %', '% infrastructure %']) THEN 'INFRASTRUCTURE'
    WHEN normalized.title LIKE ANY (ARRAY['% qa %', '% sdet %']) THEN 'QA'
    WHEN normalized.title LIKE ANY (ARRAY['% embedded %', '% firmware %', '% bios %', '% hardware %', '% robotics %', '% semiconductor %', '% fpga %', '% vlsi %', '% asic %', '% mechatronics %']) THEN 'HARDWARE'
    WHEN normalized.title LIKE ANY (ARRAY['% helpdesk %']) THEN 'IT_SUPPORT'
    WHEN normalized.title LIKE ANY (ARRAY['% ai %', '% ml %', '% llm %', '% genai %', '% nlp %', '% mlops %', '% aiml %']) THEN 'AI_ML'
    WHEN normalized.title LIKE ANY (ARRAY['% statistician %']) THEN 'DATA_SCIENCE'
    WHEN normalized.title LIKE ANY (ARRAY['% ux %']) THEN 'DESIGN'
    WHEN normalized.title LIKE ANY (ARRAY['% apm %']) THEN 'PRODUCT'
    WHEN normalized.title LIKE ANY (ARRAY['% programmer %', '% sde %', '% swe %', '% backend %', '% frontend %', '% fullstack %']) THEN 'SOFTWARE'
    WHEN normalized.title LIKE ANY (ARRAY['% sales %', '% sdr %', '% bdr %']) THEN 'SALES'
    WHEN normalized.title LIKE ANY (ARRAY['% marketing %', '% seo %', '% sem %', '% copywriter %', '% communications %']) THEN 'MARKETING'
    WHEN normalized.title LIKE ANY (ARRAY['% hr %', '% hrbp %', '% recruiter %', '% recruiting %', '% recruitment %']) THEN 'PEOPLE'
    WHEN normalized.title LIKE ANY (ARRAY['% finance %', '% financial %', '% accountant %', '% accounting %', '% bookkeeper %', '% auditor %', '% treasury %', '% fpa %', '% payroll %', '% controller %']) THEN 'FINANCE'
    WHEN normalized.title LIKE ANY (ARRAY['% legal %', '% lawyer %', '% attorney %', '% paralegal %', '% counsel %', '% compliance %']) THEN 'LEGAL'
    WHEN normalized.title LIKE ANY (ARRAY['% logistics %', '% procurement %', '% warehouse %', '% inventory %', '% fulfillment %']) THEN 'SUPPLY_CHAIN'
    WHEN normalized.title LIKE ANY (ARRAY['% consulting %', '% consultant %', '% strategy %']) THEN 'STRATEGY'
    WHEN normalized.title LIKE ANY (ARRAY['% operations %', '% pmo %']) THEN 'OPERATIONS'
    WHEN normalized.title LIKE ANY (ARRAY['% nurse %', '% nursing %', '% physician %', '% pharmacist %', '% clinical %', '% healthcare %', '% medical %', '% biotech %', '% biologist %', '% chemist %']) THEN 'HEALTH_SCIENCE'
    WHEN normalized.title LIKE ANY (ARRAY['% manufacturing %', '% construction %']) THEN 'INDUSTRIAL'
    WHEN normalized.title LIKE ANY (ARRAY['% teacher %', '% teaching %', '% educator %', '% lecturer %', '% instructor %', '% tutor %', '% curriculum %']) THEN 'EDUCATION'
  END AS category
  FROM normalized
), classified AS (
  SELECT title_matches.id, COALESCE(
    CASE WHEN title_matches.category = 'SOFTWARE' THEN CASE
      WHEN title_matches.title LIKE ANY (ARRAY['% qa %', '% sdet %']) THEN 'QA'
      WHEN title_matches.title LIKE ANY (ARRAY['% appsec %', '% infosec %', '% devsecops %']) THEN 'SECURITY'
      WHEN title_matches.title LIKE ANY (ARRAY['% android %', '% ios %', '% mobile %']) THEN 'MOBILE'
      WHEN title_matches.title LIKE ANY (ARRAY['% embedded %', '% firmware %', '% robotics %']) THEN 'HARDWARE'
      WHEN title_matches.title LIKE ANY (ARRAY['% ai %', '% ml %', '% mlops %', '% llm %']) THEN 'AI_ML'
      WHEN title_matches.title LIKE ANY (ARRAY['% devops %', '% sre %', '% infrastructure %']) THEN 'INFRASTRUCTURE'
      ELSE title_matches.category
    END ELSE title_matches.category END,
    team.category,
    department.category
  ) AS category
  FROM title_matches
  LEFT JOIN role_team AS team ON team.name = title_matches.team
  LEFT JOIN role_team AS department ON department.name = title_matches.department
)
UPDATE "jobs" AS job
SET role_category = classified.category
FROM classified
WHERE job.id = classified.id
  AND job.role_category IS DISTINCT FROM classified.category;
