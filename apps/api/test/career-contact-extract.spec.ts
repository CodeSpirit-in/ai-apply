import { JSDOM } from 'jsdom';
import {
  advanceRocketReachFlow,
  clickRocketReachRevealButton,
  coreBrandName,
  detectContactPageAuth,
  detectLinkedInSearchLimit,
  extractAllUnlockedEmails,
  extractGoogleLinkedInProfiles,
  extractGoogleRocketReachUrls,
  extractLinkedInCompanyUrl,
  extractLinkedInCompanyWebsite,
  extractLinkedInPeople,
  extractRocketReachPeople,
  extractRocketReachProfileDetails,
  extractWorkEmails,
  isLikelyTargetCompany,
  isMaskedOrInvalidEmail,
} from '../../extension/src/content/career-contact-extract';
import { rankCareerContacts } from '../../extension/src/background/career-contacts';

describe('career Chrome contact extractor & ranker', () => {
  it('strips ATS display suffixes so "Lokal App" matches LinkedIn "Lokal"', () => {
    expect(coreBrandName('Lokal App')).toBe('Lokal');
    expect(coreBrandName('Razorpay Software Pvt Ltd')).toBe('Razorpay');

    const dom = new JSDOM(
      `<html><body>
        <aside><a href="https://www.linkedin.com/company/unrelated-app/">Lokal App Fake Sidebar</a></aside>
        <main><ul>
          <li class="reusable-search__result-container">
            <a href="https://www.linkedin.com/company/getlokal/?miniCompanyUrn=1"><img alt="Lokal logo" /></a>
            <a href="https://www.linkedin.com/company/getlokal/?miniCompanyUrn=1">Lokal</a>
            <p>Technology, Information and Internet • Bengaluru • 58K followers</p>
          </li>
          <li class="reusable-search__result-container">
            <a href="https://www.linkedin.com/company/lokal-app-studio/">Lokal App Studio</a>
            <p>12 followers</p>
          </li>
        </ul></main>
      </body></html>`,
      { url: 'https://www.linkedin.com/search/results/companies/?keywords=Lokal%20App' },
    );
    expect(extractLinkedInCompanyUrl(dom.window.document, 'Lokal App')).toBe(
      'https://www.linkedin.com/company/getlokal',
    );
  });

  it('skips empty LinkedIn photo-avatar links and picks the real person name anchor', () => {
    const dom = new JSDOM(
      `<html><body><main><ul>
        <li class="reusable-search__result-container">
          <a href="https://www.linkedin.com/in/priya-nair-hr/?miniProfileUrn=1"><img alt="" /></a>
          <a href="https://www.linkedin.com/in/priya-nair-hr/?miniProfileUrn=1"><span aria-hidden="true">Priya Nair</span></a>
          <div class="entity-result__primary-subtitle">Talent Acquisition Lead at Lokal</div>
        </li>
      </ul></main></body></html>`,
      { url: 'https://www.linkedin.com/search/results/people/?keywords=Lokal%20HR' },
    );
    const people = extractLinkedInPeople(dom.window.document);
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({
      name: 'Priya Nair',
      title: 'Talent Acquisition Lead at Lokal',
      linkedinUrl: 'https://www.linkedin.com/in/priya-nair-hr',
    });
  });

  it('extracts current employees from LinkedIn company /people/ tab cards', () => {
    const dom = new JSDOM(
      `<html><body><main>
        <section class="org-people-profile-card">
          <div class="org-people-profile-card__profile-info">
            <a href="https://www.linkedin.com/in/ananya-product/"><img alt="" /></a>
            <a href="https://www.linkedin.com/in/ananya-product/">Ananya Rao</a>
            <div class="org-people-profile-card__profile-title">Product Analyst II · SQL, Growth</div>
          </div>
        </section>
      </main></body></html>`,
      { url: 'https://www.linkedin.com/company/getlokal/people/?keywords=Product%20Analyst' },
    );
    const people = extractLinkedInPeople(dom.window.document);
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({
      name: 'Ananya Rao',
      title: 'Product Analyst II · SQL, Growth',
      linkedinUrl: 'https://www.linkedin.com/in/ananya-product',
    });
  });

  it('detects login and security verification gates without bypassing them', () => {
    const login = new JSDOM('<title>Sign In | LinkedIn</title><input type="password" />', {
      url: 'https://www.linkedin.com/login',
    });
    expect(detectContactPageAuth(login.window.document)).toBe('NEEDS_LOGIN');

    const check = new JSDOM('<title>Security Verification</title><p>Let us do a quick security check</p>', {
      url: 'https://www.linkedin.com/checkpoint/challenge/123',
    });
    expect(detectContactPageAuth(check.window.document)).toBe('NEEDS_VERIFICATION');
  });

  it('extracts matching LinkedIn company URL and visible people cards', () => {
    const companyDom = new JSDOM(
      `<html><body>
        <a href="https://www.linkedin.com/company/other-corp/?trk=1">Other Corp</a>
        <a href="https://www.linkedin.com/company/lokal-app/?miniCompanyUrn=abc">Lokal App</a>
      </body></html>`,
      { url: 'https://www.linkedin.com/search/results/companies/?keywords=Lokal%20App' },
    );
    expect(extractLinkedInCompanyUrl(companyDom.window.document, 'Lokal App')).toBe(
      'https://www.linkedin.com/company/lokal-app',
    );

    const peopleDom = new JSDOM(
      `<html><body><main><ul>
        <li class="reusable-search__result-container">
          <a href="https://www.linkedin.com/in/priya-nair-hr/?miniProfileUrn=1">
            <span aria-hidden="true">Priya Nair</span>
          </a>
          <div class="entity-result__primary-subtitle">Talent Acquisition Lead at Lokal App</div>
        </li>
        <li class="reusable-search__result-container">
          <a href="https://www.linkedin.com/in/anon/">
            <span aria-hidden="true">LinkedIn Member</span>
          </a>
          <div class="entity-result__primary-subtitle">Product Analyst</div>
        </li>
        <li class="reusable-search__result-container">
          <a href="https://www.linkedin.com/in/rohan-analytics/?trk=search">
            <span aria-hidden="true">Rohan Mehta</span>
          </a>
          <div class="entity-result__primary-subtitle">Senior Product Analyst at Lokal App</div>
        </li>
      </ul></main></body></html>`,
      { url: 'https://www.linkedin.com/search/results/people/?keywords=Lokal%20App' },
    );
    const people = extractLinkedInPeople(peopleDom.window.document);
    expect(people).toHaveLength(2);
    expect(people[0]).toMatchObject({
      name: 'Priya Nair',
      title: 'Talent Acquisition Lead at Lokal App',
      linkedinUrl: 'https://www.linkedin.com/in/priya-nair-hr',
    });
    expect(people[1]).toMatchObject({
      name: 'Rohan Mehta',
      linkedinUrl: 'https://www.linkedin.com/in/rohan-analytics',
    });
  });

  it('extracts work emails from RocketReach cards and ignores personal/unrelated entries', () => {
    expect(extractWorkEmails('contact priya@lokalapp.com or personal@gmail.com')).toEqual(['priya@lokalapp.com']);

    const rrDom = new JSDOM(
      `<html><body><main>
        <div class="rr-card">
          <h3>Priya Nair</h3>
          <span class="title">Talent Acquisition Lead</span>
          <span class="company">Lokal App</span>
          <a href="https://www.linkedin.com/in/priya-nair-hr">LinkedIn</a>
          <p>priya@lokalapp.com · priya@gmail.com</p>
        </div>
        <div class="rr-card">
          <h3>Other Guy</h3>
          <span class="title">CEO</span>
          <span class="company">Unrelated Startup</span>
          <p>ceo@unrelated.com</p>
        </div>
      </main></body></html>`,
      { url: 'https://rocketreach.co/person?keyword=Lokal%20App' },
    );
    const people = extractRocketReachPeople(rrDom.window.document, 'Lokal App');
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({
      name: 'Priya Nair',
      workEmail: 'priya@lokalapp.com',
      linkedinUrl: 'https://www.linkedin.com/in/priya-nair-hr',
      source: 'RocketReach tab',
    });
  });

  it('merges LinkedIn + RocketReach contacts and picks HR + CTO/CEO + 2 referral peers', () => {
    const ranked = rankCareerContacts('Lokal App', 'Product Analyst - II', [
      {
        name: 'Priya Nair',
        title: 'Talent Acquisition Lead',
        linkedinUrl: 'https://www.linkedin.com/in/priya-nair-hr',
        source: 'LinkedIn tab',
      },
      {
        name: 'Priya Nair',
        title: 'Talent Acquisition Lead at Lokal App',
        linkedinUrl: 'https://www.linkedin.com/in/priya-nair-hr',
        workEmail: 'priya@lokalapp.com',
        source: 'RocketReach tab',
      },
      {
        name: 'Vikram Rao',
        title: 'Co-Founder & CEO',
        linkedinUrl: 'https://www.linkedin.com/in/vikram-ceo',
        workEmail: 'vikram@lokalapp.com',
        source: 'RocketReach tab',
      },
      {
        name: 'Rohan Mehta',
        title: 'Senior Product Analyst',
        linkedinUrl: 'https://www.linkedin.com/in/rohan-mehta',
        source: 'LinkedIn tab',
      },
      {
        name: 'Sneha Verma',
        title: 'Product Analyst',
        linkedinUrl: 'https://www.linkedin.com/in/sneha-verma',
        workEmail: 'sneha@lokalapp.com',
        source: 'RocketReach tab',
      },
      {
        name: 'Kiran Das',
        title: 'Business Analyst',
        linkedinUrl: 'https://www.linkedin.com/in/kiran-das',
        source: 'LinkedIn tab',
      },
    ]);

    expect(ranked.contacts.filter((c) => c.track === 'HIRING').map((c) => c.name)).toEqual([
      'Vikram Rao',
      'Priya Nair',
    ]);
    expect(ranked.contacts.find((c) => c.name === 'Priya Nair')?.workEmail).toBe('priya@lokalapp.com');
    expect(ranked.contacts.filter((c) => c.track === 'REFERRAL').map((c) => c.name)).toEqual([
      'Sneha Verma',
      'Rohan Mehta',
    ]);
    expect(ranked.alternateReferralContacts.map((c) => c.name)).toEqual(['Kiran Das']);
  });

  it('extracts official company website URL from LinkedIn /about/ and ignores social links', () => {
    const dom = new JSDOM(
      `<html><body><main>
        <dl>
          <dt>Website</dt>
          <dd><a href="https://getlokalapp.com/?utm_source=linkedin">https://getlokalapp.com</a></dd>
          <dt>Twitter</dt>
          <dd><a href="https://twitter.com/lokalapp">Twitter</a></dd>
        </dl>
      </main></body></html>`,
      { url: 'https://www.linkedin.com/company/getlokal/about/' },
    );
    expect(extractLinkedInCompanyWebsite(dom.window.document)).toBe('https://getlokalapp.com');

    const socialOnly = new JSDOM(
      `<html><body><main><a href="https://play.google.com/store/apps/details?id=x">Visit website</a></main></body></html>`,
      { url: 'https://www.linkedin.com/company/getlokal/about/' },
    );
    expect(extractLinkedInCompanyWebsite(socialOnly.window.document)).toBeUndefined();
  });

  it('extracts inline work email, strips pronouns, skips degree-noise lines, and picks CEO + CTO + Technical HR + Hiring Manager', () => {
    const dom = new JSDOM(
      `<html><body><main><ul>
        <li class="org-people-profiles-module__profile-item">
          <a href="https://www.linkedin.com/in/kavya-tech-hr/">Kavya Sharma (She/Her) 🇮🇳</a>
          <div>2nd degree connection</div>
          <div>Technical Recruiter at Acme · Send CV to kavya@acme.com</div>
        </li>
      </ul></main></body></html>`,
      { url: 'https://www.linkedin.com/company/acme/people/?keywords=Technical%20Recruiter' },
    );
    const people = extractLinkedInPeople(dom.window.document);
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({
      name: 'Kavya Sharma',
      workEmail: 'kavya@acme.com',
      title: 'Technical Recruiter at Acme · Send CV to kavya@acme.com',
    });

    const ranked = rankCareerContacts('Acme', 'Backend Engineer', [
      { name: 'Kavya Sharma', title: 'Technical Recruiter', source: 'LinkedIn tab', workEmail: 'kavya@acme.com' },
      { name: 'Riya Verma', title: 'HR Manager', source: 'LinkedIn tab' },
      { name: 'Arjun Patel', title: 'CTO & Co-Founder', source: 'LinkedIn tab' },
      { name: 'Neha Singh', title: 'Engineering Manager', source: 'LinkedIn tab' },
      { name: 'Dev Kumar', title: 'Senior Backend Engineer', source: 'LinkedIn tab' },
    ]);
    expect(ranked.contacts.filter((c) => c.track === 'HIRING').map((c) => c.name)).toEqual([
      'Arjun Patel',
      'Neha Singh',
      'Kavya Sharma',
      'Riya Verma',
    ]);
    expect(ranked.contacts.filter((c) => c.track === 'REFERRAL').map((c) => c.name)).toEqual(['Dev Kumar']);
  });

  it('detects LinkedIn monthly commercial search limit warning', () => {
    const dom = new JSDOM('<main><p>You have reached the monthly limit for profile searches. Upgrade to Sales Navigator.</p></main>');
    expect(detectLinkedInSearchLimit(dom.window.document)).toBe(true);
    const ok = new JSDOM('<main><p>58K followers · Technology</p></main>');
    expect(detectLinkedInSearchLimit(ok.window.document)).toBe(false);
  });

  it('filters masked/placeholder emails and detects Google /sorry/ verification gate', () => {
    expect(isMaskedOrInvalidEmail('j***@acme.com')).toBe(true);
    expect(isMaskedOrInvalidEmail('first.last@acme.com')).toBe(true);
    expect(isMaskedOrInvalidEmail('logo@2x.png')).toBe(true);
    expect(isMaskedOrInvalidEmail('gmail.com@getlokalapp.com')).toBe(true);
    expect(isMaskedOrInvalidEmail('yahoo.co.in@acme.com')).toBe(true);
    expect(isMaskedOrInvalidEmail('arjun.patel@acme.com')).toBe(false);
    expect(extractWorkEmails('Teaser j***@acme.com real arjun@acme.com dummy support@rocketreach.co')).toEqual(['arjun@acme.com']);
    expect(extractAllUnlockedEmails('@gmail.com@getlokalapp.com')).toEqual([]);
    const teaserDom = new JSDOM(
      `<html><body><main>
        <h1>Jani Pasha Email &amp; Phone Number</h1>
        <p>Co-Founder and CEO @ Lokal</p>
        <div><span>@gmail.com</span><span>@getlokalapp.com</span></div>
        <button id="cta">View Jani Pasha's Email &amp; Phone Number</button>
      </main></body></html>`,
      { url: 'https://rocketreach.co/jani-pasha-email_7660414' },
    );
    expect(extractRocketReachProfileDetails(teaserDom.window.document).allEmails).toEqual([]);
    expect(advanceRocketReachFlow(teaserDom.window.document)).toBe('clicked-profile-cta');

    const sorry = new JSDOM('<title>Sorry...</title><p>Our systems have detected unusual traffic from your computer network.</p>', {
      url: 'https://www.google.com/sorry/index?continue=https://www.google.com/search',
    });
    expect(detectContactPageAuth(sorry.window.document)).toBe('NEEDS_VERIFICATION');
  });

  it('ranks natural Google RocketReach profile URLs (with or without _b) and avoids foreign lookalikes', () => {
    const dom = new JSDOM(
      `<html><body><main>
        <a href="https://rocketreach.co/pricing">Pricing</a>
        <div class="g"><a href="https://rocketreach.co/maxime-blanchet-email_16499">Maxime Blanchet TONIQ Co-founder</a> m***@lokal-app.fr</div>
        <div class="g"><a href="https://rocketreach.co/jani-pasha-email_7660414">Jani Pasha Email &amp; Phone Number | Lokal Co-Founder</a> @getlokalapp.com</div>
        <a href="/url?q=https%3A%2F%2Frocketreach.co%2Farjun-patel-email_b123456">Arjun Patel - CTO at Acme</a>
        <a href="https://rocketreach.co/lokal-email-format_b111">Lokal Email Format</a>
      </main></body></html>`,
      { url: 'https://www.google.com/search?q=lokal+app+ceo+rocketreach' },
    );
    const urls = extractGoogleRocketReachUrls(dom.window.document, 'Lokal App', undefined, 'getlokalapp.com');
    expect(urls[0]).toBe('https://rocketreach.co/jani-pasha-email_7660414');
    expect(urls).toContain('https://rocketreach.co/lokal-email-format_b111');
    expect(urls).not.toContain('https://rocketreach.co/pricing');
  });

  it('extracts matching LinkedIn profiles from natural Google keyword searches (e.g. "Lokal App CEO linkedin")', () => {
    const dom = new JSDOM(
      `<html><body><main>
        <div class="g">
          <a href="https://in.linkedin.com/in/jani-pasha-lokal/">
            <h3>Jani Pasha - Co-Founder and CEO - Lokal | LinkedIn</h3>
          </a>
          <p>Co-Founder and CEO at Lokal (getlokalapp.com) · Bengaluru</p>
        </div>
        <div class="g">
          <a href="https://www.linkedin.com/in/random-other/">
            <h3>Random Person - Sales - Unrelated Co | LinkedIn</h3>
          </a>
          <p>Sales at Unrelated</p>
        </div>
      </main></body></html>`,
      { url: 'https://www.google.com/search?q=Lokal+App+CEO+linkedin' },
    );
    const profiles = extractGoogleLinkedInProfiles(dom.window.document, 'Lokal App', 'CEO', 'getlokalapp.com');
    expect(profiles).toEqual([
      {
        name: 'Jani Pasha',
        title: 'Co-Founder and CEO',
        company: 'Lokal',
        linkedinUrl: 'https://www.linkedin.com/in/jani-pasha-lokal',
        source: 'LinkedIn tab',
      },
    ]);
  });

  it('follows exact RocketReach flow: View Name Email & Phone -> click @domain cell -> click Get Contact Info -> extract ALL emails', () => {
    // Step 1: Public profile page (Screenshot 3)
    const profileDom = new JSDOM(
      `<html><title>Jani Pasha Email &amp; Phone Number</title><body><main>
        <h1>Jani Pasha Email &amp; Phone Number</h1>
        <p>Co-Founder and CEO @ Lokal</p>
        <button id="cta">View Jani's Email &amp; Phone Number</button>
        <button id="upgrade">Get Unlimited Access</button>
      </main></body></html>`,
      { url: 'https://rocketreach.co/jani-pasha-email_7660414' },
    );
    let upgradeClicked = false;
    let ctaClicked = false;
    profileDom.window.document.getElementById('upgrade')?.addEventListener('click', () => { upgradeClicked = true; });
    profileDom.window.document.getElementById('cta')?.addEventListener('click', () => { ctaClicked = true; });
    expect(advanceRocketReachFlow(profileDom.window.document)).toBe('clicked-profile-cta');
    expect(ctaClicked).toBe(true);
    expect(upgradeClicked).toBe(false);

    // Step 2: /person table (Screenshot 4) — clicks @getlokalapp.com cell to open drawer!
    const tableDom = new JSDOM(
      `<html><body><main><table><tbody>
        <tr>
          <td>Jani Pasha</td>
          <td><button>Get Contact Info</button></td>
          <td>Co-Founder and CEO</td>
          <td>Lokal</td>
          <td id="domainCell">@getlokalapp.com</td>
        </tr>
      </tbody></table></main></body></html>`,
      { url: 'https://rocketreach.co/person?id%5B%5D=7660414%3AJani+Pasha' },
    );
    let domainClicked = false;
    tableDom.window.document.getElementById('domainCell')?.addEventListener('click', () => { domainClicked = true; });
    expect(advanceRocketReachFlow(tableDom.window.document, 'Jani Pasha')).toBe('clicked-work-email-cell');
    expect(domainClicked).toBe(true);

    // Step 2b: /person table where Work Email cell is `—` (em-dash) with NO `Get Contact Info` button (Nitesh Kumar screenshot!)
    const dashTableDom = new JSDOM(
      `<html><body><main><table>
        <thead><tr><th>Name</th><th>Title</th><th>Company</th><th>Location</th><th>Work Email</th></tr></thead>
        <tbody><tr>
          <td>Nitesh Kumar</td>
          <td>Senior manager - Supply...</td>
          <td>Lokal</td>
          <td>Bengaluru, KA, IN</td>
          <td id="dashCell">—</td>
        </tr></tbody>
      </table></main></body></html>`,
      { url: 'https://rocketreach.co/person?id%5B%5D=186791243%3ANitesh+Kumar&start=1&pageSize=10' },
    );
    let dashClicked = false;
    dashTableDom.window.document.getElementById('dashCell')?.addEventListener('click', () => { dashClicked = true; });
    expect(advanceRocketReachFlow(dashTableDom.window.document, 'Nitesh Kumar')).toBe('clicked-work-email-cell');
    expect(dashClicked).toBe(true);

    // Step 3: Drawer open BEFORE reveal (Screenshot 5) — clicks blue Get Contact Info inside drawer!
    const drawerBeforeDom = new JSDOM(
      `<html><body><main>
        <aside id="drawer">
          <h2>Jani Pasha</h2>
          <p>Co-Founder and CEO @ Lokal</p>
          <div>Overview Signals Activity More Info</div>
          <div>@getlokalapp.com Work</div>
          <div>@gmail.com Personal</div>
          <button id="getInfo">Get Contact Info</button>
          <h3>Job History</h3>
        </aside>
      </main></body></html>`,
      { url: 'https://rocketreach.co/person?id%5B%5D=7660414%3AJani+Pasha' },
    );
    let getInfoClicked = false;
    drawerBeforeDom.window.document.getElementById('getInfo')?.addEventListener('click', () => { getInfoClicked = true; });
    expect(advanceRocketReachFlow(drawerBeforeDom.window.document, 'Jani Pasha')).toBe('clicked-get-contact-info');
    expect(getInfoClicked).toBe(true);

    // Step 4: Drawer open AFTER reveal (Screenshot 6) — extracts BOTH work AND personal emails!
    const drawerAfterDom = new JSDOM(
      `<html><body><main>
        <aside id="drawer">
          <h2>Jani Pasha</h2>
          <p>Co-Founder and CEO @ Lokal</p>
          <div>Overview Signals Activity More Info</div>
          <div><span>jani@getlokalapp.com</span> <button>Rate this info</button></div>
          <div><span>mjaniit2009@gmail.com</span> <button>Rate this info</button></div>
          <h3>Job History</h3>
        </aside>
      </main></body></html>`,
      { url: 'https://rocketreach.co/person?id%5B%5D=7660414%3AJani+Pasha' },
    );
    const details = extractRocketReachProfileDetails(drawerAfterDom.window.document, ['aryantiwari1308@gmail.com']);
    expect(details.name).toBe('Jani Pasha');
    expect(details.title).toBe('Co-Founder and CEO');
    expect(details.company).toBe('Lokal');
    expect(isLikelyTargetCompany('Lokal', 'Lokal App', 'getlokalapp.com')).toBe(true);
    expect(isLikelyTargetCompany('TONIQ', 'Lokal App', 'getlokalapp.com')).toBe(false);
    expect(details.email).toBe('jani@getlokalapp.com');

    // MUST NEVER click row "Get Contact Info" button (only Work Email cell / name cell!)
    const rowNoEmailCell = new JSDOM(
      `<html><body><main><table><tbody><tr>
        <td id="nameCell">Jani Pasha</td>
        <td><button id="rowGetInfo">Get Contact Info</button></td>
        <td>Co-Founder and CEO</td>
      </tr></tbody></table></main></body></html>`,
      { url: 'https://rocketreach.co/person?id%5B%5D=7660414%3AJani+Pasha' },
    );
    let rowBtnClicked = false;
    let nameClicked = false;
    rowNoEmailCell.window.document.getElementById('rowGetInfo')?.addEventListener('click', () => { rowBtnClicked = true; });
    rowNoEmailCell.window.document.getElementById('nameCell')?.addEventListener('click', () => { nameClicked = true; });
    expect(advanceRocketReachFlow(rowNoEmailCell.window.document, 'Jani Pasha', true)).toBe('clicked-work-email-cell');
    expect(rowBtnClicked).toBe(false);
    expect(nameClicked).toBe(true);
    expect(details.allEmails).toEqual([
      { email: 'jani@getlokalapp.com', type: 'work' },
      { email: 'mjaniit2009@gmail.com', type: 'personal' },
    ]);
    // Must NEVER return the logged-in user's own email from header/nav when the /person drawer is closed!
    const tableWithUserHeaderDom = new JSDOM(
      `<html><body>
        <header><span>Account: aryantiwari1308@gmail.com</span></header>
        <main>
          <div>aryantiwari1308@gmail.com</div>
          <table><tbody><tr><td>Jani Pasha</td><td><button>Get Contact Info</button></td><td>Co-Founder and CEO</td><td>@getlokalapp.com</td></tr></tbody></table>
        </main>
      </body></html>`,
      { url: 'https://rocketreach.co/person?id%5B%5D=7660414%3AJani+Pasha' },
    );
    expect(extractRocketReachProfileDetails(tableWithUserHeaderDom.window.document, ['aryantiwari1308@gmail.com']).allEmails).toEqual([]);
    expect(extractRocketReachProfileDetails(tableWithUserHeaderDom.window.document).allEmails).toEqual([]);

    // Must ignore user email on public profile while CTA button exists so we always click into /person!
    const pubWithHeaderDom = new JSDOM(
      `<html><body>
        <header>aryantiwari1308@gmail.com</header>
        <main>
          <h1>Jani Pasha Email &amp; Phone Number</h1>
          <p>Co-Founder and CEO @ Lokal</p>
          <a href="mailto:aryantiwari1308@gmail.com">aryantiwari1308@gmail.com</a>
          <button>View Jani's Email &amp; Phone Number</button>
        </main>
      </body></html>`,
      { url: 'https://rocketreach.co/jani-pasha-email_7660414' },
    );
    expect(extractRocketReachProfileDetails(pubWithHeaderDom.window.document, ['aryantiwari1308@gmail.com']).allEmails).toEqual([]);
    expect(extractAllUnlockedEmails('preview a***@x.com jani@getlokalapp.com mjaniit2009@gmail.com')).toEqual([
      { email: 'jani@getlokalapp.com', type: 'work' },
      { email: 'mjaniit2009@gmail.com', type: 'personal' },
    ]);
  });

  it('extracts unmasked email & format hint on RocketReach profile and never clicks Upgrade/Subscribe', () => {
    const dom = new JSDOM(
      `<html><body><main>
        <h1>Arjun Patel</h1>
        <p>Most common email format is first.last@acme.com</p>
        <p>Preview: a***@acme.com</p>
        <a href="mailto:arjun.patel@acme.com">arjun.patel@acme.com</a>
        <a href="https://www.linkedin.com/in/arjun-patel-cto/">LinkedIn</a>
        <button id="upgrade">Upgrade to unlock all</button>
        <button id="subscribe">Subscribe</button>
      </main></body></html>`,
      { url: 'https://rocketreach.co/arjun-patel-email_b123456' },
    );
    let upgradeClicked = false;
    dom.window.document.getElementById('upgrade')?.addEventListener('click', () => { upgradeClicked = true; });
    dom.window.document.getElementById('subscribe')?.addEventListener('click', () => { upgradeClicked = true; });

    expect(extractRocketReachProfileDetails(dom.window.document)).toMatchObject({
      email: 'arjun.patel@acme.com',
      linkedinUrl: 'https://www.linkedin.com/in/arjun-patel-cto',
      emailFormat: 'first.last@acme.com',
      limitReached: false,
    });
    expect(clickRocketReachRevealButton(dom.window.document)).toBe(false);
    expect(upgradeClicked).toBe(false);

    const revealDom = new JSDOM(
      `<html><body><main><button id="reveal">View Email</button></main></body></html>`,
      { url: 'https://rocketreach.co/arjun-patel-email_b123456' },
    );
    let revealClicked = false;
    revealDom.window.document.getElementById('reveal')?.addEventListener('click', () => { revealClicked = true; });
    expect(clickRocketReachRevealButton(revealDom.window.document)).toBe(true);
    expect(revealClicked).toBe(true);
  });
});
