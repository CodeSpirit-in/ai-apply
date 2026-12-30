import { JSDOM } from 'jsdom';
import {
  coreBrandName,
  detectContactPageAuth,
  detectLinkedInSearchLimit,
  extractLinkedInCompanyUrl,
  extractLinkedInCompanyWebsite,
  extractLinkedInPeople,
  extractRocketReachPeople,
  extractWorkEmails,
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
      'Kavya Sharma',
      'Arjun Patel',
      'Riya Verma',
      'Neha Singh',
    ]);
    expect(ranked.contacts.filter((c) => c.track === 'REFERRAL').map((c) => c.name)).toEqual(['Dev Kumar']);
  });

  it('detects LinkedIn monthly commercial search limit warning', () => {
    const dom = new JSDOM('<main><p>You have reached the monthly limit for profile searches. Upgrade to Sales Navigator.</p></main>');
    expect(detectLinkedInSearchLimit(dom.window.document)).toBe(true);
    const ok = new JSDOM('<main><p>58K followers · Technology</p></main>');
    expect(detectLinkedInSearchLimit(ok.window.document)).toBe(false);
  });
});
