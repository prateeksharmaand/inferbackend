import { competitionOf, parseKeywordImport, parseNumber, popularityOf } from './keyword-import';

describe('parseKeywordImport', () => {
  it('reads a Semrush Keyword Magic Tool CSV export', () => {
    const csv = '\uFEFFKeyword,Intent,Volume,Trend,Keyword Difficulty Index,CPC (USD),Competitive Density,SERP Features,Number of results\n'
      + '"ai game coach",Informational,"1,300","0.5,0.6",34,0.42,0.12,"Video, People also ask",1200000\n'
      + 'BGMI Highlights Maker,"Commercial, Transactional",880,,52,0.10,0.3,,\n';
    const r = parseKeywordImport(csv);
    expect(r.columns).toEqual(expect.arrayContaining(['keyword', 'intent', 'searchVolume', 'difficulty', 'cpc']));
    expect(r.rows).toEqual([
      { keyword: 'ai game coach', searchVolume: 1300, difficulty: 34, cpc: 0.42, intent: 'informational', serpPosition: undefined, rankingUrl: undefined },
      { keyword: 'bgmi highlights maker', searchVolume: 880, difficulty: 52, cpc: 0.1, intent: 'commercial, transactional', serpPosition: undefined, rankingUrl: undefined },
    ]);
  });

  it('reads a table copied from the Semrush web app (tab separated, K suffixes)', () => {
    const tsv = 'Keyword\tIntent\tVolume\tKD %\tCPC (USD)\ngrief support app\tI\t1.2K\t45%\t$1.10\n';
    const [row] = parseKeywordImport(tsv).rows;
    expect(row).toMatchObject({ keyword: 'grief support app', searchVolume: 1200, difficulty: 45, cpc: 1.1, intent: 'informational' });
  });

  it('reads Organic Research positions with the ranking URL', () => {
    const csv = 'Keyword;Position;Previous position;Search Volume;Keyword Difficulty;CPC;URL\nmemorial app;14;18;390;22;0.3;https://beyondlife.family/\n';
    const [row] = parseKeywordImport(csv).rows;
    expect(row).toMatchObject({ keyword: 'memorial app', serpPosition: 14, searchVolume: 390, difficulty: 22, rankingUrl: 'https://beyondlife.family/' });
  });

  it('treats a plain list as keywords and de-duplicates', () => {
    const r = parseKeywordImport('Voice of loved one\nvoice of loved one\n\n  talk to late father ai \n');
    expect(r.rows.map((x) => x.keyword)).toEqual(['voice of loved one', 'talk to late father ai']);
    expect(r.skipped).toBe(1);
  });

  it('caps rows and ignores rows without a keyword', () => {
    const r = parseKeywordImport('Keyword,Volume\n,100\na,1\nb,2\nc,3\n', 2);
    expect(r.rows.map((x) => x.keyword)).toEqual(['a', 'b']);
    expect(r.skipped).toBe(2);
  });
});

describe('helpers', () => {
  it('parses vendor numbers', () => {
    expect(parseNumber('2,400')).toBe(2400);
    expect(parseNumber('3.5M')).toBe(3_500_000);
    expect(parseNumber('n/a')).toBeUndefined();
    expect(parseNumber('')).toBeUndefined();
  });
  it('buckets volume and difficulty', () => {
    expect([popularityOf(50), popularityOf(5000), popularityOf(20000)]).toEqual(['low', 'medium', 'high']);
    expect([competitionOf(10), competitionOf(55), competitionOf(80)]).toEqual(['low', 'medium', 'high']);
  });
});
