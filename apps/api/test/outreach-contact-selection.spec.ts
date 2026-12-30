import { contactSelectionForAccount, parseOutreachContactSelection } from '../../extension/src/lib/outreach-contact-selection';
import { applicationContactSearches } from '../../../packages/config/src/job-urls';

describe('browser-assisted application outreach', () => {
  it('builds four direct search URLs for company, hiring, referral, and RocketReach', () => {
    const searches = applicationContactSearches('Bright & Labs', 'Frontend Engineer').map(({ url }) => new URL(url));
    expect(searches.map((search) => search.origin)).toEqual([
      'https://www.linkedin.com',
      'https://www.linkedin.com',
      'https://www.linkedin.com',
      'https://rocketreach.co',
    ]);
    expect(searches[0].pathname).toContain('/search/results/companies/');
    expect(searches[0].searchParams.get('keywords')).toBe('Bright & Labs');
    expect(searches[1].searchParams.get('keywords')).toBe('Bright & Labs recruiter OR hiring manager OR CTO OR CEO');
    expect(searches[2].searchParams.get('keywords')).toBe('Bright & Labs Frontend Engineer');
    expect(searches[3].searchParams.get('keyword')).toBe('Bright & Labs Frontend Engineer');
  });

  it('imports a person and their work email from the highlighted text only', () => {
    const selected = 'Anu Rao\nTalent Acquisition Partner\nanu@bright.example.org';
    const selection = parseOutreachContactSelection(selected, 'https://rocketreach.co/person/profile', 'selection-1');
    expect(selection).toEqual({
      id: 'selection-1', source: 'RocketReach', text: selected, name: 'Anu Rao', title: 'Talent Acquisition Partner',
      workEmails: ['anu@bright.example.org'], linkedinUrl: undefined,
    });
  });

  it('imports a LinkedIn profile link without its query and leaves an unselected email blank', () => {
    const selection = parseOutreachContactSelection('Sam Shah\nSenior Frontend Engineer', 'https://www.linkedin.com/in/sam-shah/?trk=sample', 'selection-2');
    expect(selection).toMatchObject({ source: 'LinkedIn', linkedinUrl: 'https://www.linkedin.com/in/sam-shah', workEmails: [] });
  });

  it('keeps multiple email candidates available for the user to choose', () => {
    const selection = parseOutreachContactSelection('first@bright.example.org and second@bright.example.org', 'https://rocketreach.co/people', 'selection-3');
    expect(selection?.workEmails).toEqual(['first@bright.example.org', 'second@bright.example.org']);
    expect(selection?.name).toBeUndefined();
  });

  it('does not consume text from an unsupported website or from an empty selection', () => {
    expect(parseOutreachContactSelection('Anu Rao', 'https://rocketreach.co.example.org/profile', 'external')).toBeNull();
    expect(parseOutreachContactSelection('', 'https://www.linkedin.com/in/anu-rao', 'empty')).toBeNull();
  });

  it('hands the selection only to the account that captured it', () => {
    const selection = parseOutreachContactSelection('anu@bright.example.org', 'https://rocketreach.co/people', 'selection-4')!;
    const entry = { selection, ownerId: 'candidate-1' };
    expect(contactSelectionForAccount(entry, 'candidate-1', 'candidate-1')).toBe(selection);
    expect(contactSelectionForAccount(entry, 'candidate-1', 'candidate-2')).toBeNull();
    expect(contactSelectionForAccount(entry, 'candidate-2', 'candidate-2')).toBeNull();
    expect(contactSelectionForAccount(entry, null, 'candidate-1')).toBeNull();
  });
});
